from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import os
import sys
import shutil
import sqlite3
import urllib.request
import pickle
import csv
import uuid
from dotenv import load_dotenv
from datetime import datetime, timezone
import warnings
import json
import time

if hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

warnings.filterwarnings("ignore")
load_dotenv()

# ── PATHS ──────────────────────────────────────────────────────────────────────
BASE_DIR    = os.path.dirname(os.path.abspath(__file__))
DATASET_DIR = os.path.join(BASE_DIR, "dataset")
MASSIVE_DIR = os.path.join(BASE_DIR, "dataset_massive")
BERT_DIR    = os.path.join(BASE_DIR, "clinicalbert_local")
CACHE_FILE  = os.path.join(BASE_DIR, "bert_clinicalbert_cache.pkl")

# ── INTERNET CHECK ─────────────────────────────────────────────────────────────
def check_internet() -> bool:
    # If running in Vercel or any cloud serverless environment, internet is always available
    if os.getenv("VERCEL") or os.getenv("AWS_LAMBDA_FUNCTION_NAME"):
        return True
    try:
        req = urllib.request.Request(
            "https://www.google.com",
            headers={"User-Agent": "Mozilla/5.0"}
        )
        with urllib.request.urlopen(req, timeout=3) as resp:
            return resp.status == 200
    except Exception:
        try:
            req = urllib.request.Request(
                "https://1.1.1.1",
                headers={"User-Agent": "Mozilla/5.0"}
            )
            with urllib.request.urlopen(req, timeout=3) as resp:
                return resp.status == 200
        except Exception:
            return False

# ── GROQ SETUP & DYNAMIC CLIENT ─────────────────────────────────────────────────
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
groq_client  = None

def get_groq_client():
    global groq_client
    if groq_client is not None:
        return groq_client
    
    key = os.getenv("GROQ_API_KEY", "").strip() or os.getenv("GROQ_KEY", "").strip()
    if not key:
        return None
    try:
        from groq import Groq
        groq_client = Groq(api_key=key, timeout=25.0)
        print("✅ Groq API Ready! (Using Llama-3.3-70B)")
        return groq_client
    except Exception as e:
        print(f"⚠️  Groq setup error: {e}")
        return None

if GROQ_API_KEY:
    get_groq_client()

# ── CSV LOADER (NO PANDAS) ─────────────────────────────────────────────────────
def read_csv_safe(filepath):
    if not os.path.exists(filepath): return None
    try:
        with open(filepath, mode='r', encoding='utf-8-sig') as f:
            reader = csv.DictReader(f)
            if reader.fieldnames:
                reader.fieldnames = [str(c).strip() for c in reader.fieldnames if c]
            return list(reader)
    except Exception as e:
        print(f"Error reading {filepath}: {e}")
        return None

# ── DATASET LOAD ───────────────────────────────────────────────────────────────
data_disease = data_desc = data_prec = data_drugs = data_training = None
symptom_cols = []
desc_col = "Description"

try:
    data_disease  = read_csv_safe(os.path.join(DATASET_DIR, "dataset.csv"))
    data_desc     = read_csv_safe(os.path.join(DATASET_DIR, "symptom_Description.csv"))
    data_prec     = read_csv_safe(os.path.join(DATASET_DIR, "symptom_precaution.csv"))
    data_drugs    = read_csv_safe(os.path.join(DATASET_DIR, "drugs_side_effects_drugs_com.csv"))
    data_training = read_csv_safe(os.path.join(DATASET_DIR, "training.csv"))

    if data_desc and len(data_desc) > 0:
        desc_keys = list(data_desc[0].keys())
        desc_col  = next((c for c in desc_keys if 'desc' in c.lower()), desc_keys[1] if len(desc_keys) > 1 else desc_keys[0])
    
    if data_disease and len(data_disease) > 0:
        symptom_cols = [c for c in data_disease[0].keys() if c.lower() != 'disease']
        unique_diseases = len(set(row.get('Disease', '') for row in data_disease if row.get('Disease')))
        print(f"✅ Core Datasets Loaded! {unique_diseases} base diseases")
except Exception as e:
    print(f"❌ Dataset Error: {e}")

# ── MEDICINE MAPPING & ALLERGY FILTER ──────────────────────────────────────────
DISEASE_TO_CONDITION = {
    "Acne": "Acne", "ADHD": "ADHD", "AIDS": "AIDS/HIV", "Allergies": "Allergies",
    "Anxiety": "Anxiety", "Asthma": "Asthma", "Bronchitis": "Bronchitis",
    "Cancer": "Cancer", "Cholesterol": "Cholesterol", "Cold": "Colds & Flu",
    "Flu": "Colds & Flu", "Influenza": "Colds & Flu", "Covid": "Covid 19",
    "Depression": "Depression", "Diabetes": "Diabetes (Type 2)",
    "Diarrhea": "Diarrhea", "Diarrhoea": "Diarrhea", "Eczema": "Eczema",
    "GERD": "GERD (Heartburn)", "Heartburn": "GERD (Heartburn)", "Gout": "Gout",
    "Hypertension": "Hypertension", "Herpes": "Herpes", "Hayfever": "Hayfever",
    "Hair Loss": "Hair Loss", "Fever": None, "Headache": None, "Migraine": None,
    "Malaria": None, "Dengue": None, "Typhoid": None,
}

FALLBACK_MEDICINES = {
    "Fever":           ["PARACETAMOL (500mg har 6 ghante)", "IBUPROFEN (400mg bukhar aur dard ke liye, khane ke baad)", "ORS / Hydration (din mein 2-3 glass)", "AZITHROMYCIN 500mg ya CEFIXIME 400mg (agar 3 din se zyada bukhar ya bacterial infection ho — doctor ki hidayat se)"],
    "Headache":        ["PARACETAMOL (500mg)", "IBUPROFEN (400mg) ya NAPROXEN (250mg)", "OMEPRAZOLE (20mg maiday ki hifazat ke liye)"],
    "Migraine":        ["SUMATRIPTAN (50mg)", "NAPROXEN (500mg) ya IBUPROFEN (400mg)", "DOMPERIDONE (10mg matli ke liye)"],
    "Malaria":         ["ARTEMETHER-LUMEFANTRINE (doctor ki hidayat se)", "CHLOROQUINE (doctor se)", "PARACETAMOL (500mg bukhar ke liye)", "ORS (hydration)"],
    "Dengue":          ["PARACETAMOL (500mg sirf bukhar ke liye — Aspirin/Ibuprofen se parhez)", "ORS (hydration)", "Doctor se zaroor milein"],
    "Typhoid":         ["AZITHROMYCIN (500mg) ya CEFIXIME (400mg) — doctor ke mashware se", "CIPROFLOXACIN (doctor se)", "PARACETAMOL (500mg bukhar ke liye)", "ORS (hydration)"],
    "Gastroenteritis": ["ORS (har dast/ulti ke baad)", "METRONIDAZOLE (400mg) ya CIPROFLOXACIN — doctor ki hidayat se", "LOPERAMIDE (2mg sirf zaroorat par)", "ZINC SULFATE (20mg)"],
    "Pneumonia":       ["AMOXICILLIN-CLAVULANATE (625mg) ya AZITHROMYCIN (500mg) — doctor ke mashware se", "PARACETAMOL (500mg bukhar ke liye)", "ACETYLCYSTEINE / Expectorant syrup"],
    "Tuberculosis":    ["RIFAMPICIN (doctor se)", "ISONIAZID (doctor se)", "ETHAMBUTOL / PYRAZINAMIDE (DOTS center se)"],
    "Jaundice":        ["SILYMARIN (Liver support — doctor se)", "ORS / Glucose hydration", "Vitamin B-Complex", "Greasy aur fried food se parhez"],
    "Chicken Pox":     ["ACYCLOVIR (doctor ki hidayat se)", "CALAMINE LOTION (khujli ke liye)", "CETIRIZINE (10mg raat ko)", "PARACETAMOL (500mg bukhar ke liye)"],
    "Arthritis":       ["IBUPROFEN (400mg) ya NAPROXEN (250mg)", "DICLOFENAC GEL (lagane ke liye)", "OMEPRAZOLE (20mg subah khali pait)"],
    "Hypertension":    ["AMLODIPINE (5mg — doctor se)", "LISINOPRIL (doctor se)", "LOSARTAN (doctor se)"],
    "Diabetes":        ["METFORMIN (500mg — doctor se)", "INSULIN (doctor se)", "Diet control aur daily walk zaroor"],
}

DISEASE_LAB_TESTS = {
    "Fever":           ["CBC (Complete Blood Count)", "MP (Malaria Parasite) & Dengue NS1 Antigen", "Typhidot / Blood Culture (agar bukhar 3 din se zyada rahe)", "CRP (C-Reactive Protein)"],
    "Headache":        ["Blood Pressure Check", "CBC (agar kamzori ya bukhar ho)", "Vision / Eye Checkup (agar bar bar sar dard ho)"],
    "Migraine":        ["Blood Pressure Monitoring", "Neurological Evaluation (agar shadeed ya bar bar ho)"],
    "Malaria":         ["MP (Malaria Parasite Smear / ICT)", "CBC (Platelets & Hemoglobin check)", "LFTs (Liver Function Test)"],
    "Dengue":          ["Dengue NS1 Antigen & IgM/IgG", "CBC (Daily Platelets & Hematocrit monitoring)", "LFTs"],
    "Typhoid":         ["Typhidot IgM/IgG & Blood Culture", "CBC", "LFTs (agar pait dard ya kamzori ho)"],
    "Gastroenteritis": ["Stool R/E (Routine Examination)", "Serum Electrolytes (Sodium/Potassium)", "CBC"],
    "Pneumonia":       ["Chest X-Ray (PA View)", "CBC & CRP", "Sputum Culture & Sensitivity"],
    "Tuberculosis":    ["Sputum AFB / GeneXpert", "Chest X-Ray", "ESR & CBC"],
    "Jaundice":        ["LFTs (Liver Function Tests & Bilirubin)", "Hepatitis A, B, C Screening", "Abdominal Ultrasound"],
    "Arthritis":       ["RA Factor & Anti-CCP", "Uric Acid & ESR / CRP", "Joint X-Ray"],
    "Hypertension":    ["ECG (Electrocardiogram)", "Lipid Profile & Renal Function Tests (RFTs)", "Fasting Blood Sugar"],
    "Diabetes":        ["HbA1c (3-month sugar average)", "Fasting & Random Blood Glucose", "Urine R/E & RFTs"],
}

# 🌟 SMART ALLERGY FILTER FUNCTION
def is_med_allergic(med_name: str, user_allergies: str) -> bool:
    if not user_allergies or user_allergies.strip().lower() in ["none", "no", "nothing", ""]:
        return False
    stop_words = {"allergy", "allergic", "from", "to", "have", "i", "am", "and", "or", "with", "a", "an", "the", "my"}
    raw_words = user_allergies.replace(',', ' ').lower().split()
    actual_allergies = [w for w in raw_words if w not in stop_words and len(w) > 2]
    
    if not actual_allergies: return False
    med_lower = med_name.lower()
    return any(alg in med_lower for alg in actual_allergies)

def get_medicines(disease_name: str, allergies: str) -> list:
    for key, meds in FALLBACK_MEDICINES.items():
        if key.lower() in disease_name.lower() or disease_name.lower() in key.lower():
            safe_meds = [m for m in meds if not is_med_allergic(m, allergies)]
            return safe_meds if safe_meds else ["Doctor se safe mutbadil (alternative) dawai lein (Allergy detected)"]
            
    if data_drugs is not None:
        try:
            condition = None
            for key, val in DISEASE_TO_CONDITION.items():
                if key.lower() in disease_name.lower() and val:
                    condition = val
                    break
                    
            matches = []
            search_term = disease_name.lower().split()[0] if disease_name.strip() else ""
            
            for row in data_drugs:
                med_cond = str(row.get('medical_condition', '')).strip().lower()
                if condition:
                    if med_cond == condition.lower(): matches.append(row)
                else:
                    if search_term and search_term in med_cond: matches.append(row)
                
            if matches:
                def get_rating(r):
                    try: return float(r.get('rating', 0))
                    except: return 0.0
                matches.sort(key=get_rating, reverse=True)
                
                seen = set()
                meds = []
                first_match = matches[0]
                drug_col = 'drug_name' if 'drug_name' in first_match else next((c for c in first_match if 'drug' in c.lower() or 'medicine' in c.lower()), None)
                
                if drug_col:
                    for row in matches:
                        drug = str(row.get(drug_col, '')).strip()
                        if drug and drug.lower() not in seen and drug.lower() != 'nan':
                            if not is_med_allergic(drug, allergies):
                                seen.add(drug.lower())
                                meds.append(drug.upper())
                        if len(meds) >= 4: break
                    if meds: return meds
        except Exception as e:
            print(f"⚠️ Medicine lookup: {e}")
            
    safe_fallback = ["PARACETAMOL (500mg har 6-8 ghante)"] if not is_med_allergic("paracetamol", allergies) else ["IBUPROFEN (400mg) - Alternative"]
    safe_fallback.append("Doctor se specific medicine lein")
    return safe_fallback

# ── BERT + TF-IDF SETUP (VERCEL SAFE BYPASS) ────────────────────────────────────
bert_tokenizer   = None
bert_model       = None
disease_index    = []
tfidf_vectorizer = None
tfidf_matrix     = None

def load_bert():
    global bert_tokenizer, bert_model, disease_index, tfidf_vectorizer, tfidf_matrix
    try:
        if not os.path.exists(BERT_DIR):
            print(f"⚠️ {BERT_DIR} not found locally. Skipping offline BERT to ensure smooth server startup.")
            return
        
        from transformers import AutoTokenizer, AutoModel
        import torch
        import numpy as np
        from sklearn.feature_extraction.text import TfidfVectorizer
        
        print(f"⏳ Loading ClinicalBERT from {BERT_DIR}...")
        bert_tokenizer = AutoTokenizer.from_pretrained(BERT_DIR)
        bert_model     = AutoModel.from_pretrained(BERT_DIR)
        bert_model.eval()
        
        if os.path.exists(CACHE_FILE):
            with open(CACHE_FILE, "rb") as f:
                cache_data = pickle.load(f)
                disease_index    = cache_data['index']
                tfidf_vectorizer = cache_data['vectorizer']
                tfidf_matrix     = cache_data['matrix']
            print(f"⚡ Loaded from Cache ({len(disease_index)} vectors)")
            return
            
        print("✅ Hybrid RAG Engine Bypassed for Vercel stability.")
        
    except Exception as e:
        print(f"⚠️ BERT/TFIDF startup safe bypass: {e}")

# ── SQLite (CROSS-PLATFORM & VERCEL SAFE) ───────────────────────────────────────
import tempfile
IS_SERVERLESS = bool(os.getenv("VERCEL") or os.getenv("AWS_LAMBDA_FUNCTION_NAME"))
LEGACY_TEMP_DB = os.path.join(tempfile.gettempdir(), "medical_data.db")
DB_NAME = LEGACY_TEMP_DB if IS_SERVERLESS else os.path.join(BASE_DIR, "medical_data.db")

def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

def get_db():
    conn = sqlite3.connect(DB_NAME, timeout=15.0)
    conn.row_factory = sqlite3.Row
    return conn

def _safe_add_column(conn, table: str, column_def: str):
    try:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column_def}")
    except Exception:
        pass

def init_db():
    try:
        if not IS_SERVERLESS and not os.path.exists(DB_NAME) and os.path.exists(LEGACY_TEMP_DB):
            try:
                shutil.copy2(LEGACY_TEMP_DB, DB_NAME)
                print(f"✅ Migrated existing SQLite database to {DB_NAME}")
            except Exception as copy_err:
                print(f"⚠️ Could not migrate legacy SQLite DB: {copy_err}")

        conn = get_db()
        conn.execute("""CREATE TABLE IF NOT EXISTS chat_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_input TEXT, allergies TEXT DEFAULT 'None',
            source TEXT, ai_response TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            user_email TEXT DEFAULT '', user_uid TEXT DEFAULT '', chat_id TEXT DEFAULT '')""")
        _safe_add_column(conn, "chat_history", "user_email TEXT DEFAULT ''")
        _safe_add_column(conn, "chat_history", "user_uid TEXT DEFAULT ''")
        _safe_add_column(conn, "chat_history", "chat_id TEXT DEFAULT ''")

        conn.execute("""CREATE TABLE IF NOT EXISTS user_profiles (
            email TEXT PRIMARY KEY, uid TEXT DEFAULT '', name TEXT DEFAULT 'Patient', profile_pic TEXT,
            age TEXT DEFAULT '', gender TEXT DEFAULT '', blood_group TEXT DEFAULT '',
            allergies TEXT DEFAULT 'None', updated_at TEXT DEFAULT '')""")
        _safe_add_column(conn, "user_profiles", "uid TEXT DEFAULT ''")
        _safe_add_column(conn, "user_profiles", "name TEXT DEFAULT 'Patient'")
        _safe_add_column(conn, "user_profiles", "age TEXT DEFAULT ''")
        _safe_add_column(conn, "user_profiles", "gender TEXT DEFAULT ''")
        _safe_add_column(conn, "user_profiles", "blood_group TEXT DEFAULT ''")
        _safe_add_column(conn, "user_profiles", "updated_at TEXT DEFAULT ''")

        conn.execute("""CREATE TABLE IF NOT EXISTS user_chats (
            chat_id TEXT PRIMARY KEY, user_uid TEXT DEFAULT '', user_email TEXT, title TEXT,
            messages_json TEXT, created_at TEXT DEFAULT '', updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)""")
        _safe_add_column(conn, "user_chats", "user_uid TEXT DEFAULT ''")
        _safe_add_column(conn, "user_chats", "created_at TEXT DEFAULT ''")

        conn.execute("""CREATE TABLE IF NOT EXISTS user_vitals (
            id TEXT PRIMARY KEY,
            user_uid TEXT DEFAULT '',
            user_email TEXT DEFAULT '',
            type TEXT DEFAULT 'vitals',
            bmi REAL,
            category TEXT,
            height REAL,
            weight REAL,
            systolic INTEGER,
            diastolic INTEGER,
            heart_rate INTEGER,
            temperature REAL,
            notes TEXT,
            created_at TEXT DEFAULT '')""")

        conn.execute("""CREATE TABLE IF NOT EXISTS user_reminders (
            id TEXT PRIMARY KEY,
            user_uid TEXT DEFAULT '',
            user_email TEXT DEFAULT '',
            medicine_name TEXT NOT NULL,
            dosage TEXT DEFAULT '',
            reminder_time TEXT NOT NULL,
            notes TEXT DEFAULT '',
            active INTEGER DEFAULT 1,
            created_at TEXT DEFAULT '')""")

        conn.commit()
        conn.close()
    except Exception as e:
        print(f"⚠️ SQLite Init Error: {e}")

def save_to_db(user_input, allergies, source, response, user_email="", user_uid="", chat_id=""):
    try:
        conn = get_db()
        conn.execute(
            """INSERT INTO chat_history (user_input, allergies, source, ai_response, created_at, user_email, user_uid, chat_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                user_input,
                allergies,
                source,
                response,
                datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                user_email or "",
                user_uid or "",
                chat_id or "",
            )
        )
        conn.commit()
        conn.close()
    except Exception as e:
        print(f"⚠️ SQLite save_to_db Error: {e}")

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    load_bert()
    yield

app = FastAPI(title="AI Medical Chatbot", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False, allow_methods=["*"], allow_headers=["*"])

_bearer = HTTPBearer(auto_error=False)

def authenticated_user(credentials: HTTPAuthorizationCredentials = Depends(_bearer)):
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Sign-in required")
    project_id = os.getenv("FIREBASE_PROJECT_ID", "ai-medical-chatbot-901c3")
    try:
        claims = id_token.verify_firebase_token(credentials.credentials, google_requests.Request(), audience=project_id)
        subject = claims.get("sub")
        if (claims.get("iss") != f"https://securetoken.google.com/{project_id}"
                or not isinstance(subject, str) or not 0 < len(subject) <= 128
                or not isinstance(claims.get("auth_time"), (int, float))
                or claims["auth_time"] > time.time()):
            raise ValueError("Invalid Firebase claims")
        return claims
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired sign-in")

def require_user_key(user_key, user):
    if user_key != user["sub"]:
        raise HTTPException(status_code=403, detail="Access denied")

# ── PROFILE, CHAT & VITALS ENDPOINTS ──────────────────────────────────────────
class ProfileData(BaseModel):
    email: str = ""
    uid: str = ""
    name: str = "Patient"
    profile_pic: Optional[str] = None
    age: str = ""
    gender: str = ""
    blood_group: str = ""
    allergies: str = "None"

class ChatSaveData(BaseModel):
    chat_id: str
    user_email: str = ""
    user_uid: str = ""
    title: str
    messages: list
    updated_at: Optional[str] = None

class ChatRenameData(BaseModel):
    title: str

class VitalSaveData(BaseModel):
    id: Optional[str] = None
    user_uid: str = ""
    user_email: str = ""
    type: str = "vitals"
    bmi: Optional[float] = None
    category: Optional[str] = None
    height: Optional[float] = None
    weight: Optional[float] = None
    systolic: Optional[int] = None
    diastolic: Optional[int] = None
    heart_rate: Optional[int] = None
    temperature: Optional[float] = None
    notes: Optional[str] = None
    created_at: Optional[str] = None

@app.post("/api/profile/save")
def save_profile(data: ProfileData, user: dict = Depends(authenticated_user)):
    data.uid = user["sub"]
    profile_key = user["sub"]
    if not profile_key:
        raise HTTPException(status_code=422, detail="Email or UID is required.")
    now_iso = utc_now_iso()
    conn = get_db()
    conn.execute("""INSERT INTO user_profiles (email, uid, name, profile_pic, age, gender, blood_group, allergies, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET
        uid = COALESCE(NULLIF(excluded.uid, ''), user_profiles.uid),
        name = excluded.name,
        profile_pic = excluded.profile_pic,
        age = excluded.age,
        gender = excluded.gender,
        blood_group = excluded.blood_group,
        allergies = excluded.allergies,
        updated_at = excluded.updated_at WHERE user_profiles.uid = excluded.uid""",
        (profile_key, data.uid or "", data.name, data.profile_pic, str(data.age or ""), data.gender or "", data.blood_group or "", data.allergies or "None", now_iso))
    conn.commit()
    conn.close()
    return {"status": "success", "updatedAt": now_iso}

@app.get("/api/profile/{user_key}")
def get_profile(user_key: str, user: dict = Depends(authenticated_user)):
    require_user_key(user_key, user)
    conn = get_db()
    profile = conn.execute(
        "SELECT * FROM user_profiles WHERE uid = ? LIMIT 1",
        (user_key,)
    ).fetchone()
    conn.close()
    if profile:
        d = dict(profile)
        return {
            "email": user.get("email", ""),
            "uid": d.get("uid", ""),
            "name": d.get("name") or "Patient",
            "profilePic": d.get("profile_pic"),
            "profile_pic": d.get("profile_pic"),
            "age": d.get("age") or "",
            "gender": d.get("gender") or "",
            "bloodGroup": d.get("blood_group") or "",
            "blood_group": d.get("blood_group") or "",
            "allergies": d.get("allergies") or "None",
            "updatedAt": d.get("updated_at") or "",
        }
    return {"name": "Patient", "profilePic": None, "profile_pic": None, "age": "", "gender": "", "bloodGroup": "", "blood_group": "", "allergies": "None"}

@app.post("/api/chats/save")
def save_chat(data: ChatSaveData, user: dict = Depends(authenticated_user)):
    data.user_uid = user["sub"]
    data.user_email = user.get("email", "")
    now_iso = data.updated_at or utc_now_iso()
    conn = get_db()
    conn.execute("""INSERT INTO user_chats (chat_id, user_uid, user_email, title, messages_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET
        user_uid = COALESCE(NULLIF(excluded.user_uid, ''), user_chats.user_uid),
        user_email = COALESCE(NULLIF(excluded.user_email, ''), user_chats.user_email),
        title = excluded.title,
        messages_json = excluded.messages_json,
        updated_at = excluded.updated_at WHERE user_chats.user_uid = excluded.user_uid""",
        (data.chat_id, data.user_uid or "", data.user_email or "", data.title, json.dumps(data.messages), now_iso, now_iso))
    conn.commit()
    conn.close()
    return {"status": "success", "updatedAt": now_iso}

@app.get("/api/chats/{user_key}")
def get_chats(user_key: str, user: dict = Depends(authenticated_user)):
    require_user_key(user_key, user)
    conn = get_db()
    chats = conn.execute(
        """SELECT chat_id, user_uid, user_email, title, messages_json, updated_at
           FROM user_chats
           WHERE user_uid = ?
           ORDER BY updated_at DESC""",
        (user_key,)
    ).fetchall()
    conn.close()
    result = []
    for c in chats:
        try:
            msgs = json.loads(c["messages_json"] or "[]")
        except Exception:
            msgs = []
        result.append({
            "id": c["chat_id"],
            "title": c["title"],
            "savedChat": msgs,
            "updatedAt": c["updated_at"],
            "user_uid": c["user_uid"],
            "user_email": c["user_email"],
        })
    return result

@app.patch("/api/chats/{chat_id}")
def rename_chat(chat_id: str, data: ChatRenameData, user: dict = Depends(authenticated_user)):
    now_iso = utc_now_iso()
    conn = get_db()
    conn.execute(
        "UPDATE user_chats SET title = ?, updated_at = ? WHERE chat_id = ? AND user_uid = ?",
        (data.title.strip(), now_iso, chat_id, user["sub"])
    )
    conn.commit()
    conn.close()
    return {"status": "success", "updatedAt": now_iso}

@app.delete("/api/chats/{chat_id}")
def delete_chat(chat_id: str, user: dict = Depends(authenticated_user)):
    conn = get_db()
    conn.execute("DELETE FROM user_chats WHERE chat_id = ? AND user_uid = ?", (chat_id, user["sub"]))
    conn.commit()
    conn.close()
    return {"status": "success"}

@app.post("/api/vitals/save")
def save_vital(data: VitalSaveData, user: dict = Depends(authenticated_user)):
    data.user_uid = user["sub"]
    data.user_email = user.get("email", "")
    record_id = (data.id or "").strip() or f"vital_{uuid.uuid4().hex[:12]}"
    created_at = data.created_at or utc_now_iso()
    conn = get_db()
    conn.execute("""INSERT INTO user_vitals (
            id, user_uid, user_email, type, bmi, category, height, weight,
            systolic, diastolic, heart_rate, temperature, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            user_uid = COALESCE(NULLIF(excluded.user_uid, ''), user_vitals.user_uid),
            user_email = COALESCE(NULLIF(excluded.user_email, ''), user_vitals.user_email),
            type = excluded.type,
            bmi = excluded.bmi,
            category = excluded.category,
            height = excluded.height,
            weight = excluded.weight,
            systolic = excluded.systolic,
            diastolic = excluded.diastolic,
            heart_rate = excluded.heart_rate,
            temperature = excluded.temperature,
            notes = excluded.notes WHERE user_vitals.user_uid = excluded.user_uid""",
        (
            record_id, data.user_uid or "", data.user_email or "", data.type,
            data.bmi, data.category, data.height, data.weight,
            data.systolic, data.diastolic, data.heart_rate, data.temperature,
            data.notes, created_at
        ))
    conn.commit()
    conn.close()
    return {"status": "success", "id": record_id, "createdAt": created_at}

@app.get("/api/vitals/{user_key}")
def get_vitals(user_key: str, user: dict = Depends(authenticated_user)):
    require_user_key(user_key, user)
    conn = get_db()
    rows = conn.execute(
        """SELECT * FROM user_vitals
           WHERE user_uid = ?
           ORDER BY created_at DESC""",
        (user_key,)
    ).fetchall()
    conn.close()
    return [
        {
            "id": r["id"],
            "type": r["type"],
            "bmi": r["bmi"],
            "category": r["category"],
            "height": r["height"],
            "weight": r["weight"],
            "systolic": r["systolic"],
            "diastolic": r["diastolic"],
            "heartRate": r["heart_rate"],
            "temperature": r["temperature"],
            "notes": r["notes"],
            "createdAt": r["created_at"],
        }
        for r in rows
    ]

@app.delete("/api/vitals/{record_id}")
def delete_vital(record_id: str, user: dict = Depends(authenticated_user)):
    conn = get_db()
    conn.execute("DELETE FROM user_vitals WHERE id = ? AND user_uid = ?", (record_id, user["sub"]))
    conn.commit()
    conn.close()
    return {"status": "success"}

class ReminderSaveData(BaseModel):
    id: Optional[str] = None
    user_uid: str = ""
    user_email: str = ""
    medicine_name: str
    dosage: str = ""
    reminder_time: str
    notes: str = ""
    active: bool = True
    created_at: Optional[str] = None

class ReminderToggleData(BaseModel):
    active: bool

@app.post("/api/reminders/save")
def save_reminder(data: ReminderSaveData, user: dict = Depends(authenticated_user)):
    data.user_uid = user["sub"]
    data.user_email = user.get("email", "")
    record_id = (data.id or "").strip() or f"rem_{uuid.uuid4().hex[:12]}"
    created_at = data.created_at or utc_now_iso()
    conn = get_db()
    conn.execute("""INSERT INTO user_reminders (
            id, user_uid, user_email, medicine_name, dosage, reminder_time, notes, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            user_uid = COALESCE(NULLIF(excluded.user_uid, ''), user_reminders.user_uid),
            user_email = COALESCE(NULLIF(excluded.user_email, ''), user_reminders.user_email),
            medicine_name = excluded.medicine_name,
            dosage = excluded.dosage,
            reminder_time = excluded.reminder_time,
            notes = excluded.notes,
            active = excluded.active WHERE user_reminders.user_uid = excluded.user_uid""",
        (
            record_id, data.user_uid or "", data.user_email or "",
            data.medicine_name.strip(), data.dosage.strip(), data.reminder_time.strip(),
            data.notes.strip(), 1 if data.active else 0, created_at
        ))
    conn.commit()
    conn.close()
    return {"status": "success", "id": record_id, "createdAt": created_at}

@app.get("/api/reminders/{user_key}")
def get_reminders(user_key: str, user: dict = Depends(authenticated_user)):
    require_user_key(user_key, user)
    conn = get_db()
    rows = conn.execute(
        """SELECT * FROM user_reminders
           WHERE user_uid = ?
           ORDER BY reminder_time ASC""",
        (user_key,)
    ).fetchall()
    conn.close()
    return [
        {
            "id": r["id"],
            "medicineName": r["medicine_name"],
            "dosage": r["dosage"],
            "time": r["reminder_time"],
            "notes": r["notes"],
            "active": bool(r["active"]),
            "createdAt": r["created_at"],
        }
        for r in rows
    ]

@app.patch("/api/reminders/{reminder_id}")
def toggle_reminder(reminder_id: str, data: ReminderToggleData, user: dict = Depends(authenticated_user)):
    conn = get_db()
    conn.execute(
        "UPDATE user_reminders SET active = ? WHERE id = ? AND user_uid = ?",
        (1 if data.active else 0, reminder_id, user["sub"])
    )
    conn.commit()
    conn.close()
    return {"status": "success"}

@app.delete("/api/reminders/{reminder_id}")
def delete_reminder(reminder_id: str, user: dict = Depends(authenticated_user)):
    conn = get_db()
    conn.execute("DELETE FROM user_reminders WHERE id = ? AND user_uid = ?", (reminder_id, user["sub"]))
    conn.commit()
    conn.close()
    return {"status": "success"}

@app.get("/api/records/{user_key}")
def get_all_records(user_key: str, user: dict = Depends(authenticated_user)):
    require_user_key(user_key, user)
    conn = get_db()
    consultations = conn.execute(
        """SELECT id, user_input, allergies, source, ai_response, created_at, chat_id
           FROM chat_history
           WHERE user_uid = ?
           ORDER BY id DESC LIMIT 100""",
        (user_key,)
    ).fetchall()
    conn.close()
    return {
        "profile": get_profile(user_key, user),
        "chats": get_chats(user_key, user),
        "vitals": get_vitals(user_key, user),
        "reminders": get_reminders(user_key, user),
        "consultations": [dict(r) for r in consultations],
    }

# ── PYDANTIC ───────────────────────────────────────────────────────────────────
class ConsultationRequest(BaseModel):
    symptoms:     str
    allergies:    str  = "None"
    conversation: list = []
    user_email:   str  = ""
    user_uid:     str  = ""
    chat_id:      str  = ""

class ConsultationResponse(BaseModel):
    ai_response: str
    source:      str
    timestamp:   str

# ── LANGUAGE DETECTION ─────────────────────────────────────────────────────────
def detect_language(text: str) -> str:
    urdu_keywords = {"hai","mera","mujhe","dard","bukhar","khansi","pait","sar","sir","gala","kia",
                     "kya","hun","ho","gaya","mein","mn","aur","ya","yeh","woh","takleef","masla",
                     "dawain","dawai","kaisa","ilaaj","ulta","ulti","qay","dast","nai","nahi","han",
                     "kese","kesa","theek"}
    if set(text.lower().split()).intersection(urdu_keywords):
        return "roman_urdu"
    return "english"

# ── NON-MEDICAL WORDS FOR OFFLINE MODE ─────────────────────────────────
NON_MEDICAL_WORDS_EN = {
    "hello", "hi", "hey", "how are you", "good morning", "good night",
    "what is your name", "who are you", "thanks", "thank you", "ok", "okay",
    "bye", "goodbye", "help me", "how old are you", "what can you do"
}

NON_MEDICAL_WORDS_UR = {
    "kasa ho", "kaise ho", "kaisa ho", "aap kaisa", "shukriya", "salam",
    "assalam", "hello", "hi", "theek ho", "kya haal", "acha", "khuda hafiz",
    "bye", "jaan", "yaar", "dost"
}

def is_non_medical_offline(text: str) -> bool:
    text_lower = text.lower().strip()
    # Guard: if any clear medical keyword is present, do NOT mark as non-medical
    medical_guards = {
        "pain", "dard", "fever", "bukhar", "chills", "cough", "khansi", "cold", "nazla", "zukaam",
        "vomit", "vomiting", "ulti", "qay", "matli", "nausea", "dast", "diarrhea", "rash", "itching",
        "khujli", "headache", "sar dard", "sir dard", "swelling", "soojan", "dizzy", "chakkar",
        "ache", "blood", "khoon", "weakness", "kamzori", "fatigue", "thakan", "breath", "saans",
        "infection", "allergy", "symptom", "disease", "bimari", "doctor", "medicine", "dawai",
        "typhoid", "malaria", "dengue", "diabetes", "jaundice", "pneumonia", "asthma", "arthritis",
        "tuberculosis", "flu", "migraine", "hypertension", "bp", "heart", "stomach", "pait", "chest", "seena"
    }
    if any(m in text_lower for m in medical_guards):
        return False

    import re
    clean_words = ' '.join(re.findall(r'\b\w+\b', text_lower))
    for phrase in NON_MEDICAL_WORDS_UR | NON_MEDICAL_WORDS_EN:
        if phrase == clean_words or re.search(r'\b' + re.escape(phrase) + r'\b', text_lower):
            return True
    return False

# ── EMERGENCY DETECTION ────────────────────────────────────────────────────────
EMERGENCY_PATTERNS = {
    "chest_cardiac": {
        "en": ["chest pain","chest pressure","chest tightness","crushing pain in chest","heart attack","pain radiating to arm","pain in jaw and chest"],
        "ur": ["seena dard","chest mein dard","seene mein jalan","seene mein bojh","dil ka dora","bayen hath mein dard","seena aur jabra dard"]
    },
    "breathing": {
        "en": ["difficulty breathing","can't breathe","cannot breathe","shortness of breath","struggling to breathe","gasping for air","choking"],
        "ur": ["saans nahi aa rahi","saans lene mein takleef","saans phool raha","saans ruk raha","dam ghut raha","gala band ho raha"]
    },
    "neuro_stroke": {
        "en": ["face drooping","slurred speech","sudden numbness one side","sudden confusion","can't move one side","loss of balance suddenly","worst headache of my life"],
        "ur": ["chehra tirha ho gaya","zaban larkharana","aik taraf sunn ho gaya","achanak behoshi","achanak chakkar aur girna","zindagi ka sab se shadeed sar dard"]
    },
    "unconscious_seizure": {
        "en": ["unconscious","passed out","fainted and not waking","seizure","convulsions","not responding"],
        "ur": ["behosh","behoshi ho gayi","dora para","jhatkay lag rahe","hosh nahi aa raha","koi response nahi de raha"]
    },
    "severe_bleeding": {
        "en": ["severe bleeding","heavy bleeding","won't stop bleeding","blood loss a lot","vomiting blood","coughing up blood"],
        "ur": ["zyada khoon beh raha","khoon rukk nahi raha","khoon ki qay","khansi mein khoon","bohat zyada khoon aa raha"]
    },
    "allergic_severe": {
        "en": ["throat swelling","swelling of throat","can't swallow suddenly","severe allergic reaction","anaphylaxis","face swelling after eating"],
        "ur": ["gala soojh gaya","achanak nigal nahi pa raha","shadeed allergy","khanay ke baad chehra soojh gaya"]
    },
    "poisoning_overdose": {
        "en": ["overdose","took too many pills","swallowed poison","drank poison","accidental poisoning","poisoned","poison"],
        "ur": ["zeher kha liya","zeher pi liya","zeher pee liya","zehar pi liya","zehar pee liya","zeher pi","zeher pee","zehar pi","zehar pee","zeher","zehar","zyada dawai kha li","goliyan zyada kha lin"]
    },
    "self_harm": {
        "en": ["want to die","kill myself","end my life","suicidal","hurting myself","self harm","no reason to live"],
        "ur": ["khudkushi","marna chahta hun","marna chahti hun","jaan dena chahta","zindagi khatam karna","apne aap ko nuksan"]
    },
    "severe_burn_trauma": {
        "en": ["severe burn","third degree burn","deep wound","broken bone visible","major accident injury"],
        "ur": ["shadeed jalna","haddi tot gayi bahar nazar aa rahi","gehra zakhm","bara accident lagi hai"]
    }
}

def detect_emergency(text: str):
    text_lower = text.lower().strip()
    for category, langs in EMERGENCY_PATTERNS.items():
        for phrase in langs["en"] + langs["ur"]:
            if phrase in text_lower:
                return category
    return None

def get_emergency_response(category: str, lang: str) -> str:
    if category == "self_harm":
        if lang == "roman_urdu":
            return "[CRITICAL WARNING] FORI TAWAJAH ZAROORI HAI\n──────────────────────────────\nAap ne jo baat share ki hai, wo bohat sanjeedgi se lene wali hai. Aap akele nahi hain aur madad mojood hai.\n\nBarae meharbani abhi kisi qareebi trusted insaan se baat karein, ya foran kisi mental health helpline / emergency services (1122) se raabta karein.\n\nYeh chatbot is qisam ki situation mein madad dene ke liye tayyar nahi hai."
        else:
            return "[CRITICAL WARNING] IMMEDIATE ATTENTION NEEDED\n──────────────────────────────\nWhat you've shared is serious, and you don't have to go through it alone.\n\nPlease reach out right now to someone you trust, or contact a mental health helpline or emergency services (1122) immediately.\n\nThis chatbot isn't equipped to support this kind of situation."
            
    if lang == "roman_urdu":
        return "[MEDICAL EMERGENCY DETECTED]\n──────────────────────────────\nAap ne jo alamat batayi hain, un mein foran professional madad zaroori ho sakti hai.\n\nFORAN QAREEBI HOSPITAL JAYEN YA EMERGENCY (1122) PAR CALL KAREIN.\n──────────────────────────────\n• Khud gaari na chalayen, kisi aur se madad lein\n• Mareez ko akela na chorein\n• Yeh chatbot emergency situations ka ilaj nahi kar sakta"
    else:
        return "[MEDICAL EMERGENCY DETECTED]\n──────────────────────────────\nThe symptoms you've described may require immediate professional attention.\n\nPLEASE GO TO THE NEAREST HOSPITAL OR CALL EMERGENCY SERVICES (1122) RIGHT AWAY.\n──────────────────────────────\n• Do not drive yourself — get someone to help\n• Do not leave the person alone\n• This chatbot cannot treat emergencies"

# ── DYNAMIC MODEL SELECTOR & RETRY ─────────────────────────────────────────────
_cached_groq_model = None

PREFERRED_CHAT_MODELS = [
    "llama-3.3-70b-versatile",
    "llama-3.1-70b-versatile",
    "llama-3.1-8b-instant",
    "llama3-70b-8192",
    "llama3-8b-8192",
    "meta-llama/llama-3.3-70b-instruct",
    "meta-llama/llama-3.1-70b-instruct",
    "meta-llama/llama-3.1-8b-instruct",
    "deepseek-r1-distill-llama-70b",
    "qwen/qwen-2.5-32b",
    "mixtral-8x7b-32768",
    "gemma2-9b-it"
]

def is_valid_chat_model(m_id: str) -> bool:
    m_lower = m_id.lower()
    blocked = ["guard", "whisper", "orpheus", "safeguard", "embed", "audio", "tts"]
    return not any(b in m_lower for b in blocked)

def get_active_groq_model(client):
    global _cached_groq_model
    if _cached_groq_model:
        return _cached_groq_model
    try:
        remote_models = [m.id for m in client.models.list().data]
        
        # 1. First priority: Check preferred chat list
        for candidate in PREFERRED_CHAT_MODELS:
            if candidate in remote_models and is_valid_chat_model(candidate):
                _cached_groq_model = candidate
                print(f"🎯 Auto-selected Groq Model: {_cached_groq_model}")
                return _cached_groq_model
                
        # 2. Second priority: Any valid chat model with llama, mixtral, gemma, qwen
        chat_candidates = [m for m in remote_models if is_valid_chat_model(m)]
        for m_id in chat_candidates:
            if any(term in m_id.lower() for term in ["llama-3", "llama3", "mixtral", "gemma", "qwen", "deepseek"]):
                _cached_groq_model = m_id
                return _cached_groq_model
                
        # 3. Fallback to first valid chat model
        if chat_candidates:
            _cached_groq_model = chat_candidates[0]
            return _cached_groq_model
            
        _cached_groq_model = "llama-3.1-8b-instant"
        return _cached_groq_model
    except Exception as e:
        print(f"⚠️ Model list query failed ({e}), using default llama-3.1-8b-instant")
        _cached_groq_model = "llama-3.1-8b-instant"
        return _cached_groq_model

def execute_groq_chat(client, messages, temperature=0.2, max_tokens=None):
    model = get_active_groq_model(client)
    kwargs = {"messages": messages, "model": model, "temperature": temperature}
    if max_tokens:
        kwargs["max_tokens"] = max_tokens
        
    try:
        return client.chat.completions.create(**kwargs)
    except Exception as e:
        err_msg = str(e).lower()
        if "model_not_found" in err_msg or "does not exist" in err_msg:
            print(f"⚠️ Model '{model}' not found. Trying fallbacks...")
            for fallback in ["llama-3.1-8b-instant", "llama-3.1-70b-versatile", "llama3-70b-8192", "llama3-8b-8192"]:
                if fallback != model:
                    try:
                        kwargs["model"] = fallback
                        resp = client.chat.completions.create(**kwargs)
                        global _cached_groq_model
                        _cached_groq_model = fallback
                        print(f"✅ Successfully switched to fallback model: {fallback}")
                        return resp
                    except Exception:
                        continue
        raise e

# ── GROQ RESPONSE ──────────────────────────────────────────────────────────────
def get_groq_response(user_text: str, allergies: str, conversation: list) -> str:
    client = get_groq_client()
    if not client:
        print("⚠️ Groq client unavailable: GROQ_API_KEY missing in environment variables!")
        return None
    lang = detect_language(user_text)
    
    if lang == "english":
        system_prompt = f"""You are an elite, highly intelligent Medical AI acting like an experienced clinical physician.
CRITICAL LANGUAGE RULE: You MUST respond entirely in pure, professional ENGLISH. Do not use a single word of Urdu.
CRITICAL DOMAIN RULE: If the input is non-medical, refuse to answer exactly with: "I am a specialized Medical AI Chatbot designed exclusively for healthcare purposes. I cannot assist with non-medical topics. Please describe your medical symptoms."

CRITICAL ALLERGY SAFETY RULE: Patient's Known Allergies = "{allergies}".
YOU MUST STRICTLY CHECK AND FILTER ALL MEDICINES against "{allergies}". NEVER recommend any medicine that matches or cross-reacts with "{allergies}" — provide safe alternatives instead and explicitly state Known Allergies in the response.

⚠️ NOTE: Words like 'ulti', 'qay', 'matli', 'dast', 'chakkar' are valid local terms for vomiting, nausea, diarrhea, dizziness etc. TREAT THEM AS VALID MEDICAL SYMPTOMS.
YOUR JOB:
1. AMBIGUOUS SYMPTOMS: If the user's CURRENT message contains ONLY a broad symptom like 'headache', 'stomach pain', 'fever' WITHOUT extra details, you MUST ask a clarifying multiple-choice question with exactly 5 options (A-E). E = Other / None of these. STOP THERE — do not give diagnosis yet.
2. CLEAR SYMPTOMS OR OPTION SELECTED: If the user provides a clear symptom OR selects an option (A, B, C, D, E), YOU MUST NEVER ASK ANOTHER QUESTION. IMMEDIATELY provide a thorough, doctor-style clinical plan in EXACTLY this format:
🩺 DIAGNOSIS / CONDITION
──────────────────────────────
[Condition Name]
📋 DESCRIPTION
──────────────────────────────
[Brief clinical explanation]
💊 RECOMMENDED MEDICINES
──────────────────────────────
• Provide a complete, balanced physician-style regimen (do NOT give only a single basic painkiller like Paracetamol alone when combination/supportive care is needed):
  - Symptom relief (e.g., antipyretic + safe anti-inflammatory/analgesic if appropriate, plus gastric protection like Omeprazole if NSAIDs are included)
  - Targeted therapy when bacterial infection is suspected or fever/infection persists (e.g., appropriate antibiotic like Azithromycin / Amoxicillin-Clavulanate / Cefixime, clearly marked "Doctor prescription advised")
  - Supportive care (hydration/ORS, antihistamine, cough syrup, or vitamins as relevant)
🔬 RECOMMENDED LAB TESTS
──────────────────────────────
• [List specific diagnostic lab tests a doctor would advise for this condition, e.g. CBC, Dengue NS1, Malaria MP, Typhidot, CRP, Urine R/E, LFTs, Chest X-Ray, etc., or state if tests are only needed if symptoms persist > 48-72 hours]
🛡️ PRECAUTIONS & HOME CARE
──────────────────────────────
• [Precaution]
⚠️ IMPORTANT MEDICAL ADVICE
──────────────────────────────
Please consult a qualified doctor before starting prescription medicines or antibiotics.
Known Allergies: {allergies}"""
    else:
        system_prompt = f"""You are an elite, highly intelligent Medical AI acting like an experienced clinical physician.
CRITICAL LANGUAGE RULE: You MUST respond entirely in pure ROMAN URDU. Do not write English sentences.
CRITICAL DOMAIN RULE: Agar user ki baat bimari se mutaliq nahi hai, toh inkaar karein: "Main ek Medical Chatbot hoon jo sirf tibbi maqasid ke liye banaya gaya hai. Barae meharbani apni bimari batayein."

CRITICAL ALLERGY SAFETY RULE: Mareez ki Known Allergies = "{allergies}".
DAWAIYON KA KHAS KHAYAL RAKHEIN. Agar "{allergies}" mein koi allergy likhi hai toh HARGIZ aisi koi dawai ya uska group nahi batana jo us allergy se match karti ho. Sirf safe mutbadil (alternative) dawaiyan batayen aur jawab ke aakhir mein Known Allergies lazmi likhein.

⚠️ DHEYAN RAHE: Alfaz jaise 'ulti', 'qay', 'matli', 'dast', 'chakkar', 'bukhar' pure medical symptoms hain. Inhein hargiz non-medical mat samjhna!
YOUR JOB:
1. AMBIGUOUS SYMPTOMS: Agar user ki CURRENT message mein sirf ek aam symptom ho jaise 'sar dard', 'stomach pain', 'bukhar' BINA kisi aur detail ke, toh LAZMI 5 options wala sawal poochein (A se E tak). E = Koi aur. Wahin ruk jayen — dawaiyan abhi mat dein.
2. CLEAR SYMPTOMS OR OPTION SELECTED: Agar user koi option chune ya detail bataye, toh HARGIZ DOBARA SAWAL MAT POOCHEIN. Foran aik tajarbakar doctor ki tarah is EXACT format mein mukammal ilaj batayen:
🩺 DIAGNOSIS / CONDITION
──────────────────────────────
[Bimari Ka Naam]
📋 DESCRIPTION
──────────────────────────────
[Tafseel]
💊 RECOMMENDED MEDICINES
──────────────────────────────
• Sirf ek aam goli (maslan sirf Paracetamol) na dein, balkeh doctor ki tarah mukammal safe dawaiyan batayen:
  - Dard/bukhar ke liye munasib dawaiyan (e.g., antipyretic + anti-inflammatory agar safe ho, aur maiday ke liye Omeprazole agar zaroorat ho)
  - Agar bacterial infection ya 2-3 din se zyada bukhar ka shuba ho toh munasib antibiotic (maslan Azithromycin / Amoxicillin-Clavulanate / Cefixime — sath likhein "Doctor ke mashware se")
  - Supportive care (ORS, syrup, ya vitamin waghera jahan zaroorat ho)
🔬 RECOMMENDED LAB TESTS
──────────────────────────────
• [Doctor ki tarah zaroori lab tests batayen jaise CBC, Dengue NS1, Malaria MP, Typhidot, Urine R/E, LFTs, Chest X-Ray waghera, ya batayen agar 2-3 din mein aaram na aaye toh kaunse test karwane chahiyen]
🛡️ PRECAUTIONS & HOME CARE
──────────────────────────────
• [Ehtiyat]
⚠️ IMPORTANT MEDICAL ADVICE
──────────────────────────────
Antibiotics ya prescription dawaiyan shuru karne se pehle kisi qualified doctor se zaroor mashwara karein.
Known Allergies: {allergies}"""

    lang_name = "ENGLISH" if lang == "english" else "ROMAN URDU"
    messages  = [{"role": "system", "content": system_prompt}]
    
    for msg in conversation[-4:]:
        msg_content = msg.get("content", "")
        if msg_content and detect_language(msg_content) == lang:
            messages.append({"role": msg.get("role", "user"), "content": msg_content})
            
    reinforced_text = f"{user_text}\n\n[SYSTEM REMINDER: Reply strictly in {lang_name}. Treat 'qay','ulti' as medical symptoms. IF current message is ONLY a vague symptom like headache/fever/stomach pain/sar dard/pait dard/bukhar with NO other details, ASK clarifying options first. IF user selected an option (A,B,C,D,E) OR gave more details, give diagnosis IMMEDIATELY in the exact format — DO NOT ask more questions.]"
    messages.append({"role": "user", "content": reinforced_text})
    
    try:
        completion = execute_groq_chat(client, messages=messages, temperature=0.2, max_tokens=900)
        result = completion.choices[0].message.content.strip().replace("*", "")
        
        refusal_markers   = ["specialized Medical AI Chatbot designed exclusively", "Main ek Medical Chatbot hoon jo sirf tibbi"]
        symptom_words     = ["pain","dard","ache","fever","bukhar","hurt","sick","bimar","takleef","symptom","alamat","sore","swelling","soojan","cough","khansi","vomit","ulti","qay","dizzy","chakkar"]
        
        is_refusal        = any(m in result for m in refusal_markers)
        has_symptom       = any(w in user_text.lower() for w in symptom_words)
        is_wrong_lang     = lang == "english" and detect_language(result) == "roman_urdu"
        
        if (is_refusal and has_symptom) or is_wrong_lang:
            retry_msgs = [{"role": "system", "content": system_prompt}, {"role": "user", "content": reinforced_text}]
            retry      = execute_groq_chat(client, messages=retry_msgs, temperature=0.2, max_tokens=900)
            return retry.choices[0].message.content.strip().replace("*", "")
            
        return result
    except Exception as e:
        print(f"⚠️  Groq API Error: {type(e).__name__}: {e}")
        return None

# ── OFFLINE DIRECT SYMPTOMS ────────────────────────────────────────────────────
OFFLINE_DIRECT_SYMPTOMS = {
    "headache": "headache", "sar dard": "headache", "sir dard": "headache",
    "fever": "fever", "bukhar": "fever", "tez bukhar": "fever", "high fever": "fever",
    "stomach pain": "stomach pain", "pait dard": "stomach pain", "maida dard": "stomach pain",
    "cough": "cough", "khansi": "cough", "cold": "cold", "nazla": "cold", "zukaam": "cold",
    "vomiting": "vomiting", "ulti": "vomiting", "matli": "vomiting", "qay": "vomiting",
    "diarrhea": "diarrhea", "dast": "diarrhea", "loose motion": "diarrhea",
    "body pain": "body pain", "badan dard": "body pain", "pathon ka dard": "body pain",
    "chest pain": "chest pain", "seena dard": "chest pain"
}

OFFLINE_DIRECT_MEDICINES = {
    "headache":    {
        "en": {
            "medicines": ["PARACETAMOL (500mg every 6-8 hrs)", "IBUPROFEN (400mg) or NAPROXEN (250mg after meal)", "OMEPRAZOLE (20mg for stomach protection if taking NSAIDs)"],
            "tests": ["Blood Pressure Check", "CBC & Vision Exam (if headache is frequent or severe)"],
            "precautions": ["Rest in a quiet, dark room", "Stay hydrated and avoid screen strain"]
        },
        "ur": {
            "medicines": ["PARACETAMOL (500mg har 6-8 ghante)", "IBUPROFEN (400mg) ya NAPROXEN (250mg khane ke baad)", "OMEPRAZOLE (20mg maiday ki hifazat ke liye)"],
            "tests": ["Blood Pressure Check", "CBC aur Nazar (Vision) ka test (agar sar dard bar bar ho)"],
            "precautions": ["Andhere aur pur-sukoon kamre mein aaram karein", "Pani zyada piyein aur screen se parhez karein"]
        }
    },
    "fever":       {
        "en": {
            "medicines": ["PARACETAMOL (500mg every 6 hrs for temperature)", "IBUPROFEN (400mg after meal for body aches & inflammation — avoid if dengue suspected)", "ORS / Electrolytes (hydration)", "AZITHROMYCIN (500mg) or CEFIXIME (400mg) — only with doctor prescription if fever > 3 days or bacterial infection"],
            "tests": ["CBC (Complete Blood Count)", "Malaria Parasite (MP) & Dengue NS1 (if high fever)", "Typhidot / Blood Culture & CRP (if fever lasts > 3 days)"],
            "precautions": ["Drink plenty of fluids and ORS", "Take complete bed rest and monitor temperature"]
        },
        "ur": {
            "medicines": ["PARACETAMOL (500mg har 6 ghante bukhar ke liye)", "IBUPROFEN (400mg khane ke baad badan dard aur soojan ke liye — agar dengue ka shuba ho toh na lein)", "ORS / Pani aur namkiyat", "AZITHROMYCIN (500mg) ya CEFIXIME (400mg) — agar 3 din se zyada bukhar ya infection ho toh doctor ke mashware se"],
            "tests": ["CBC (Complete Blood Count)", "Malaria (MP) aur Dengue NS1 Test", "Typhidot / Blood Culture aur CRP (agar bukhar 3 din se zyada rahe)"],
            "precautions": ["Pani, juice aur ORS zyada piyein", "Mukammal aaram karein aur bukhar check karte rahein"]
        }
    },
    "stomach pain":{
        "en": {
            "medicines": ["OMEPRAZOLE (20mg before breakfast)", "ANTACID SYRUP (Maalox / Gaviscon)", "DROTAVERINE (40mg for cramps)", "METRONIDAZOLE (400mg — doctor advised if infection/diarrhea)"],
            "tests": ["CBC & Stool R/E", "H. Pylori Stool Antigen (if persistent acidity)", "Abdominal Ultrasound (if severe or right-sided pain)"],
            "precautions": ["Eat light, bland food", "Avoid spicy, oily, and acidic foods"]
        },
        "ur": {
            "medicines": ["OMEPRAZOLE (20mg nashtay se pehle)", "ANTACID SYRUP (Maalox / Gaviscon)", "DROTAVERINE (40mg maror aur dard ke liye)", "METRONIDAZOLE (400mg — infection ho toh doctor ke mashware se)"],
            "tests": ["CBC aur Stool R/E", "H. Pylori Test (agar tezabiyat bar bar ho)", "Abdominal Ultrasound (agar dard shadeed ho)"],
            "precautions": ["Halka aur sada khana khayen", "Masalay aur tali hui cheezon se parhez karein"]
        }
    },
    "cough":       {
        "en": {
            "medicines": ["DEXTROMETHORPHAN / Cough Syrup", "CETIRIZINE (10mg at night if allergic cough)", "AMOXICILLIN-CLAVULANATE (625mg) or AZITHROMYCIN (500mg) — doctor advised if productive/bacterial cough with fever"],
            "tests": ["CBC & CRP", "Chest X-Ray (if cough lasts > 1 week or with fever)", "Sputum Test (if persistent phlegm)"],
            "precautions": ["Drink warm water and take steam", "Avoid cold drinks and dusty air"]
        },
        "ur": {
            "medicines": ["DEXTROMETHORPHAN / Khansi ka Syrup", "CETIRIZINE (10mg raat ko allergy wali khansi ke liye)", "AMOXICILLIN-CLAVULANATE (625mg) ya AZITHROMYCIN (500mg) — agar balgham ya bukhar sath ho toh doctor ke mashware se"],
            "tests": ["CBC aur CRP", "Chest X-Ray (agar khansi 1 hafte se zyada rahe ya bukhar ho)", "Sputum (Balgham) Test"],
            "precautions": ["Garam pani piyein aur bhaap (steam) lein", "Thandi cheezon aur dhool se parhez karein"]
        }
    },
    "cold":        {
        "en": {
            "medicines": ["CETIRIZINE (10mg once daily)", "PARACETAMOL (500mg for body aches/fever)", "SALINE NASAL SPRAY", "VITAMIN C + ZINC"],
            "tests": ["No routine lab test needed unless fever > 3 days (then CBC)"],
            "precautions": ["Take steam inhalation twice daily", "Rest and drink warm fluids"]
        },
        "ur": {
            "medicines": ["CETIRIZINE (10mg rozana)", "PARACETAMOL (500mg bukhar ya dard ke liye)", "SALINE NASAL SPRAY (naak kholne ke liye)", "VITAMIN C + ZINC"],
            "tests": ["Aam tor par test ki zaroorat nahi jab tak bukhar 3 din se zyada na rahe (phir CBC)"],
            "precautions": ["Din mein 2 dafa bhaap (steam) lein", "Aaram karein aur garam mashroobat piyein"]
        }
    },
    "vomiting":    {
        "en": {
            "medicines": ["ONDANSETRON (4mg) or DOMPERIDONE (10mg before meal)", "ORS (small frequent sips)", "OMEPRAZOLE (20mg)"],
            "tests": ["Serum Electrolytes & CBC (if persistent vomiting)", "LFTs & Abdominal Ultrasound (if accompanied by abdominal pain/jaundice)"],
            "precautions": ["Take small sips of ORS/water", "Avoid solid or oily food until settled"]
        },
        "ur": {
            "medicines": ["ONDANSETRON (4mg) ya DOMPERIDONE (10mg khane se pehle)", "ORS (thoda thoda kar ke)", "OMEPRAZOLE (20mg)"],
            "tests": ["Serum Electrolytes aur CBC (agar ulti na ruke)", "LFTs aur Ultrasound (agar pait dard ya yarqan ki alamat hon)"],
            "precautions": ["Pani aur ORS ke chote ghoont piyein", "Jab tak tabiyat sambhle sakht ya oily khana na khayen"]
        }
    },
    "diarrhea":    {
        "en": {
            "medicines": ["ORS (after every loose stool)", "ZINC SULFATE (20mg)", "METRONIDAZOLE (400mg) or CIPROFLOXACIN — doctor advised if bacterial/bloody diarrhea", "LOPERAMIDE (2mg if non-infectious)"],
            "tests": ["Stool R/E & Stool Culture", "Serum Electrolytes & CBC (if dehydration or fever)"],
            "precautions": ["Drink plenty of ORS and clean water", "Avoid dairy, street food, and spicy meals"]
        },
        "ur": {
            "medicines": ["ORS (har dast ke baad)", "ZINC SULFATE (20mg)", "METRONIDAZOLE (400mg) ya CIPROFLOXACIN — agar infection ya maror ho toh doctor ke mashware se", "LOPERAMIDE (2mg)"],
            "tests": ["Stool R/E aur Culture", "Serum Electrolytes aur CBC (agar kamzori ya bukhar ho)"],
            "precautions": ["Pani aur ORS zyada piyein", "Doodh aur bahar ke khane se parhez karein"]
        }
    },
    "body pain":   {
        "en": {
            "medicines": ["IBUPROFEN (400mg) or DICLOFENAC (50mg after meal)", "PARACETAMOL (500mg)", "OMEPRAZOLE (20mg for stomach protection)", "VITAMIN D3 / B-COMPLEX (if fatigue)"],
            "tests": ["CBC & ESR/CRP", "Vitamin D & Calcium Levels (if chronic body/bone aches)"],
            "precautions": ["Take adequate rest", "Apply warm compress on sore muscles"]
        },
        "ur": {
            "medicines": ["IBUPROFEN (400mg) ya DICLOFENAC (50mg khane ke baad)", "PARACETAMOL (500mg)", "OMEPRAZOLE (20mg maiday ki hifazat ke liye)", "VITAMIN D3 / B-COMPLEX"],
            "tests": ["CBC aur ESR/CRP", "Vitamin D aur Calcium Test (agar jism mein dard bar bar rahe)"],
            "precautions": ["Mukammal aaram karein", "Dard wali jagah par garam patti se senk karein"]
        }
    },
    "chest pain":  {
        "en": {
            "medicines": ["⚠️ SEEK EMERGENCY CARE IMMEDIATELY"],
            "tests": ["Urgent ECG, Troponin-I & Chest X-Ray at Emergency Department"],
            "precautions": ["Rest immediately", "Do not exert yourself"]
        },
        "ur": {
            "medicines": ["⚠️ FORAN HOSPITAL JAYEN"],
            "tests": ["Fori ECG, Troponin-I aur Chest X-Ray Emergency mein karwayen"],
            "precautions": ["Foran aaram karein", "Koi zor wala kaam na karein"]
        }
    }
}

def format_offline_direct_response(symptom: str, allergies: str, lang: str) -> str:
    lang_key = "ur" if lang == "roman_urdu" else "en"
    data = OFFLINE_DIRECT_MEDICINES.get(symptom, {}).get(lang_key)
    if not data: return None
    
    safe_medicines = [m for m in data["medicines"] if not is_med_allergic(m, allergies)]
    if not safe_medicines:
        safe_medicines = ["Doctor se safe mutbadil dawai lein (Allergy Detected)"] if lang == "roman_urdu" else ["Consult doctor for safe alternative (Allergy Detected)"]
        
    meds_formatted = '\n'.join(['• ' + m for m in safe_medicines])
    tests_formatted = '\n'.join(['• ' + t for t in data.get("tests", ["Consult doctor if symptoms persist > 48-72 hours"])])
    prec_formatted = '\n'.join(['• ' + p for p in data["precautions"]])
    
    if lang == "roman_urdu":
        desc = "Yeh aam alamat (symptom) hai. Doctor-style mukammal aaram aur tashkhees ke liye neechay di gayi hidayat par amal karein."
        return f"🩺 PRELIMINARY RELIEF / CONDITION\n──────────────────────────────\n{symptom.upper()}\n📋 DESCRIPTION\n──────────────────────────────\n{desc}\n💊 RECOMMENDED MEDICINES (Tajaweez Karda Dawaiyan)\n──────────────────────────────\n{meds_formatted}\n🔬 RECOMMENDED LAB TESTS (Zaroori Tests)\n──────────────────────────────\n{tests_formatted}\n🛡️ PRECAUTIONS & HOME CARE (Ehtiyati Tadabeer)\n──────────────────────────────\n{prec_formatted}\n⚠️ IMPORTANT MEDICAL ADVICE (Zaroori Mashwara)\n──────────────────────────────\nAntibiotics ya prescription dawaiyan shuru karne se pehle doctor se zaroor mashwara karein.\nKnown Allergies: {allergies}"
    else:
        desc = "This is a common clinical presentation. Follow the preliminary treatment and diagnostic guidelines below."
        return f"🩺 PRELIMINARY RELIEF / CONDITION\n──────────────────────────────\n{symptom.upper()}\n📋 DESCRIPTION\n──────────────────────────────\n{desc}\n💊 RECOMMENDED MEDICINES\n──────────────────────────────\n{meds_formatted}\n🔬 RECOMMENDED LAB TESTS\n──────────────────────────────\n{tests_formatted}\n🛡️ PRECAUTIONS & HOME CARE\n──────────────────────────────\n{prec_formatted}\n⚠️ IMPORTANT MEDICAL ADVICE\n──────────────────────────────\nPlease consult a qualified doctor before starting antibiotics or prescription medications.\nKnown Allergies: {allergies}"

def normalize_for_bert(text: str) -> str:
    text_lower = text.lower().strip()
    mapping = {
        "sar dard": "headache", "sir dard": "headache", "bukhar": "fever", "tez bukhar": "high fever",
        "pait dard": "stomach pain", "maida dard": "stomach pain", "khansi": "continuous cough",
        "nazla": "runny nose", "ulti": "vomiting", "matli": "nausea", "dast": "diarrhea loose motion",
        "qay": "vomiting", "badan dard": "muscle pain body ache", "kamar dard": "back pain",
        "gala dard": "sore throat", "khujli": "itching skin rash", "aankh": "eye", "aankhon": "eyes",
        "dard": "pain", "chati": "chest", "seena": "chest", "dil": "heart", "chakkar": "dizziness",
        "thakan": "fatigue", "kamzori": "weakness", "saans": "breath", "khoon": "blood", "jild": "skin",
    }
    for k in sorted(mapping.keys(), key=len, reverse=True):
        if k in text_lower:
            text_lower = text_lower.replace(k, mapping[k])
    return text_lower

def format_disease_response(disease: str, allergies: str, lang: str) -> str:
    description = ""
    if data_desc:
        for row in data_desc:
            if disease.lower() in str(row.get('Disease', '')).lower():
                description = str(row.get(desc_col, ''))
                break
        
    precautions = []
    if data_prec:
        for row in data_prec:
            if disease.lower() in str(row.get('Disease', '')).lower():
                for i in range(1, 5):
                    col = f'Precaution_{i}'
                    val = str(row.get(col, '')).strip()
                    if val and val.lower() != 'nan':
                        precautions.append(val.capitalize())
                break
                    
    medicines = get_medicines(disease, allergies)
    lab_tests = []
    for k, tests in DISEASE_LAB_TESTS.items():
        if k.lower() in disease.lower() or disease.lower() in k.lower():
            lab_tests = tests
            break
    if not lab_tests:
        lab_tests = ["CBC (Complete Blood Count) & CRP (agar alamat 2-3 din se zyada rahein)"] if lang == "roman_urdu" else ["CBC (Complete Blood Count) & CRP (if symptoms persist > 2-3 days)"]
    test_text = "\n".join([f"• {t}" for t in lab_tests])
    
    if lang == "roman_urdu":
        description = description or "Tafseel local database mein mojood nahi. Doctor se ruju karein."
        prec_text   = "\n".join([f"• {p}" for p in precautions]) if precautions else "• Aaram karein\n• Pani zyada piyein\n• Doctor se milein"
        med_h, test_h, pr_h, adv_h = "💊 RECOMMENDED MEDICINES (Tajaweez Karda Dawaiyan)", "🔬 RECOMMENDED LAB TESTS (Zaroori Tests)", "🛡️ PRECAUTIONS & HOME CARE (Ehtiyati Tadabeer)", "⚠️ IMPORTANT MEDICAL ADVICE (Zaroori Mashwara)"
    else:
        description = description or "Clinical data not found locally. Consult a doctor."
        prec_text   = "\n".join([f"• {p}" for p in precautions]) if precautions else "• Rest and hydrate\n• See a doctor."
        med_h, test_h, pr_h, adv_h = "💊 RECOMMENDED MEDICINES", "🔬 RECOMMENDED LAB TESTS", "🛡️ PRECAUTIONS & HOME CARE", "⚠️ IMPORTANT MEDICAL ADVICE"
        
    med_text = "\n".join([f"• {m}" for m in medicines])
    return f"🩺 DIAGNOSIS / CONDITION\n──────────────────────────────\n{disease}\n📋 DESCRIPTION\n──────────────────────────────\n{description}\n{med_h}\n──────────────────────────────\n{med_text}\n{test_h}\n──────────────────────────────\n{test_text}\n{pr_h}\n──────────────────────────────\n{prec_text}\n{adv_h}\n──────────────────────────────\nThis is offline AI-assisted information. Always consult a qualified doctor.\nKnown Allergies: {allergies}"

def hybrid_rag_search(user_text: str):
    if not disease_index or bert_model is None or tfidf_vectorizer is None: return None, 0.0
    try:
        import torch
        import numpy as np
        from sklearn.metrics.pairwise import cosine_similarity
        
        inputs = bert_tokenizer(user_text, return_tensors="pt", truncation=True, max_length=128, padding=True)
        with torch.no_grad(): out = bert_model(**inputs)
        
        user_emb     = out.last_hidden_state[:, 0, :].squeeze().numpy()
        user_tfidf   = tfidf_vectorizer.transform([user_text])
        tfidf_scores = cosine_similarity(user_tfidf, tfidf_matrix).flatten()
        
        best_disease, best_score = None, 0.0
        
        for idx, item in enumerate(disease_index):
            bert_score   = float(np.dot(user_emb, item["vector"]) / (np.linalg.norm(user_emb) * np.linalg.norm(item["vector"]) + 1e-8))
            hybrid_score = (bert_score * 0.4) + (tfidf_scores[idx] * 0.6)
            if hybrid_score > best_score:
                best_score   = hybrid_score
                best_disease = item["disease"]
                
        if best_score < 0.55: return None, best_score
        return best_disease, best_score
    except Exception as e:
        return None, 0.0

def match_dataset_disease(user_text: str):
    text_lower = user_text.lower().strip()
    
    # 1. Direct disease name match in clinical description database
    if data_desc:
        for row in data_desc:
            d_name = str(row.get('Disease', '')).strip()
            if d_name and (d_name.lower() in text_lower or text_lower in d_name.lower()):
                return d_name
                
    # 2. Symptom overlap match against training dataset features
    if data_training:
        import re
        normalized = normalize_for_bert(text_lower)
        tokens = set(re.findall(r'\b\w+\b', normalized))
        
        disease_scores = {}
        for row in data_training:
            disease = row.get('prognosis') or row.get('Disease')
            if not disease:
                continue
            matches = 0
            for col, val in row.items():
                if col not in ['prognosis', 'Disease'] and str(val).strip() == '1':
                    col_clean = col.replace('_', ' ').lower()
                    if col_clean in normalized:
                        matches += 3
                    elif set(col_clean.split()).intersection(tokens):
                        matches += 1
            disease_scores[disease] = max(disease_scores.get(disease, 0), matches)
            
        sorted_d = sorted(disease_scores.items(), key=lambda x: x[1], reverse=True)
        if sorted_d and sorted_d[0][1] >= 2:
            return sorted_d[0][0]
            
    return None

def ensure_allergy_display(response_text: str, allergies: str, lang: str) -> str:
    if not response_text:
        return response_text
    clean_allergy = (allergies or "None").strip() or "None"
    has_allergy_line = "known allergies" in response_text.lower()
    if has_allergy_line:
        return response_text
    if clean_allergy.lower() not in ("none", "no", "nothing", ""):
        note = (
            f"Allergy Safety Check: '{clean_allergy}' ko madde-nazar rakh kar dawaiyan filter ki gayi hain."
            if lang == "roman_urdu"
            else f"Allergy Safety Check: All medicines have been screened against '{clean_allergy}'."
        )
        return f"{response_text}\n\n🛡️ Known Allergies: {clean_allergy}\n{note}"
    return f"{response_text}\n\n🛡️ Known Allergies: {clean_allergy}"

# ── MAIN ENDPOINT ──────────────────────────────────────────────────────────────
@app.post("/api/consultation", response_model=ConsultationResponse)
def get_diagnosis(request: ConsultationRequest):
    if not request.symptoms.strip():
        raise HTTPException(status_code=422, detail="Symptoms cannot be empty.")
        
    user_text    = request.symptoms.strip()
    allergies    = request.allergies.strip() or "None"
    conversation = request.conversation or []
    timestamp    = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    lang         = detect_language(user_text)
    
    user_email   = (request.user_email or "").strip()
    user_uid     = (request.user_uid or "").strip()
    chat_id      = (request.chat_id or "").strip()

    # ── Emergency check — sab se pehle ────────────────────────────────────────
    emergency_cat = detect_emergency(user_text)
    if emergency_cat:
        response_text = get_emergency_response(emergency_cat, lang)
        return ConsultationResponse(ai_response=response_text, source=f"emergency_{emergency_cat}", timestamp=timestamp)
        
    internet      = check_internet()
    response_text = None
    source        = "unknown"
    
    # ── ONLINE: Groq handles everything ───────────────────────────────────────
    client = get_groq_client()
    if client:
        response_text = get_groq_response(user_text, allergies, conversation)
        if response_text:
            source = "groq_llama3_70b"
        else:
            print("⚠️ Online Groq call returned None, falling back to offline...")
    else:
        if internet:
            print("⚠️ [WARNING] Device has internet access, but GROQ_API_KEY is not configured in Vercel environment variables!")
        
    # ── OFFLINE: Local system ──────────────────────────────────────────────────
    if not response_text:
        if is_non_medical_offline(user_text):
            if lang == "roman_urdu":
                response_text = "Main ek Medical AI Chatbot hoon. Main sirf bimariyon aur sehat se mutaliq sawaalon ka jawab de sakta hoon.\n\nBarae meharbani apni takleef ya symptoms batayein."
            else:
                response_text = "I am a Medical AI Chatbot. I can only assist with health and medical related questions.\n\nPlease describe your symptoms or medical condition."
            source = "non_medical_offline"
        else:
            text_lower = user_text.lower().strip()
            matched    = None
            for keyword, mapped in OFFLINE_DIRECT_SYMPTOMS.items():
                if keyword in text_lower:
                    matched = mapped
                    break
                    
            if matched:
                response_text = format_offline_direct_response(matched, allergies, lang)
                source        = "offline_direct"
            else:
                expanded       = normalize_for_bert(user_text)
                disease, score = hybrid_rag_search(expanded)
                
                # If vector search is unavailable or yields no confident match, use dataset matcher
                if not disease:
                    disease = match_dataset_disease(user_text)
                
                if disease:
                    response_text = format_disease_response(disease, allergies, lang)
                    source        = "dataset_offline"
                else:
                    if lang == "roman_urdu":
                        response_text = f"⚠️ DIAGNOSIS UNCONFIRMED\n──────────────────────────────\nMeri offline database aapki alamat ('{user_text}') ko theek se pehchan nahi pa rahi.\n\nGhalat dawai dene se behtar hai ke main aapse maazrat karun. Barae meharbani internet connect karein (online mode ke liye) ya kisi qualified doctor se ruju karein."
                    else:
                        response_text = f"⚠️ DIAGNOSIS UNCONFIRMED\n──────────────────────────────\nMy offline database cannot confidently diagnose your symptom ('{user_text}').\n\nTo ensure your safety, I will not recommend unverified medications. Please connect to the internet for the advanced online AI or consult a qualified doctor."
                    source = "not_found"
                    
    if response_text and source not in ("non_medical_offline",):
        response_text = ensure_allergy_display(response_text, allergies, lang)

    return ConsultationResponse(ai_response=response_text, source=source, timestamp=timestamp)

# ── DIAGNOSTIC / DEBUG ENDPOINT ────────────────────────────────────────────────
def debug_status():
    api_key = os.getenv("GROQ_API_KEY", "").strip() or os.getenv("GROQ_KEY", "").strip()
    has_key = bool(api_key)
    masked_key = (api_key[:6] + "..." + api_key[-4:]) if len(api_key) > 10 else ("Configured" if api_key else "NOT SET")
    client = get_groq_client()
    
    test_result = "Not attempted (client not ready - GROQ_API_KEY is missing)"
    active_model = "None"
    available_models = []
    
    if client:
        try:
            available_models = [m.id for m in client.models.list().data if is_valid_chat_model(m.id)]
        except Exception:
            pass
        try:
            resp = execute_groq_chat(
                client,
                messages=[{"role": "user", "content": "hi"}],
                max_tokens=10
            )
            active_model = get_active_groq_model(client)
            test_result = f"SUCCESS ({active_model}): {resp.choices[0].message.content.strip()}"
        except Exception as err:
            test_result = f"ERROR: {type(err).__name__}: {str(err)}"
            active_model = get_active_groq_model(client)
            
    return {
        "is_vercel": bool(os.getenv("VERCEL")),
        "groq_api_key_set": has_key,
        "groq_key_preview": masked_key,
        "groq_client_ready": bool(client),
        "active_model": active_model,
        "groq_test_call": test_result,
        "available_chat_models": available_models,
        "version": "8.6.2 — Pure Chat Model Selection & Diagnostics"
    }

# ── HEALTH CHECK ───────────────────────────────────────────────────────────────
@app.get("/")
def health_check():
    client = get_groq_client()
    internet = check_internet()
    active_model = get_active_groq_model(client) if client else "None"
    return {
        "status":           "Active",
        "mode":             f"Online (Groq {active_model})" if client else "Offline (Direct Fallback)",
        "groq_ready":       bool(client),
        "internet":         internet,
        "is_vercel":        bool(os.getenv("VERCEL")),
        "vectors_indexed":  len(disease_index),
        "version":          "8.6.1 — Vercel Bulletproof Stable Version"
    }
