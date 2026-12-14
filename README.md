# AI Medical Chatbot

A medical information chatbot with a React web interface, a Python API, and an Android app built with Capacitor. The project combines an online Groq-powered consultation flow with a local dataset-based fallback, along with patient profile and health tracking features.

> **Educational project:** Responses can be inaccurate or incomplete. This application is not a medical device and must not be used for diagnosis, prescribing, emergencies, or as a substitute for a qualified clinician. Clinical review and security work are required before use with real patients.

## Features

- Medical chat with online and local fallback paths, including English and Roman Urdu support.
- Emergency-related prompts and a shortcut to call emergency services.
- Patient profiles, chat history, health records, vitals, and medicine reminders.
- Firebase authentication and Firestore integration, with local and backend storage paths.
- Speech input and text-to-speech support, subject to device and browser capabilities.
- Responsive web interface and an Android project using Capacitor.

## Technology

| Area | Technology |
| --- | --- |
| Web interface | React, Vite, CSS |
| Android | Capacitor, Android Studio |
| API | Python, FastAPI, Uvicorn |
| AI and data | Groq API, CSV datasets, optional local ClinicalBERT resources |
| Storage and authentication | SQLite, Firebase Authentication, Firestore |

## Project structure

```text
src/                 React pages, components, context, and utilities
public/              Public web assets, including the app logo
backend/             FastAPI application, datasets, and backend requirements
api/                 Serverless API entry point
android/             Capacitor Android project
.env.example         Example environment variables
```

## Run locally

### Requirements

- Node.js and npm compatible with the versions in `package.json`.
- Python and pip.
- A Firebase project for authentication and Firestore features.
- A Groq API key for the online AI consultation path. Without it, online responses are unavailable; local fallback capabilities depend on the data and optional models present.

### 1. Configure the environment

Copy `.env.example` to `.env` in the project root and replace the placeholders with your own settings. For local web development, set `VITE_API_URL=http://localhost:8000`. The backend loads `GROQ_API_KEY` from the environment or a `.env` file available to it.

```powershell
Copy-Item .env.example .env
```

Never commit `.env`, API keys, patient information, or local database files. Vite variables prefixed with `VITE_` are included in the client build and must not contain private secrets. Firebase web configuration identifies a project; access to data must be protected by properly configured Firebase security rules.

### 2. Start the API

From the project root:

```powershell
python -m venv backend/venv
.\backend\venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
python -m uvicorn main:app --app-dir backend --reload --port 8000
```

The API will be available at `http://127.0.0.1:8000`, with interactive documentation at `http://127.0.0.1:8000/docs`.

### 3. Start the website

Open another terminal in the project root:

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite. To create a production web build, run `npm run build`.

## Android app

Install Android Studio, an Android SDK, and a Java version compatible with the Android Gradle build. Set `VITE_API_URL` to an HTTPS backend URL accessible from the phone: `localhost` on a phone refers to the phone itself, not your computer.

After changing web code or environment variables, run from the project root:

```powershell
npm run cap:sync
npm run cap:open
```

In Android Studio, let Gradle sync finish, then use **Build > Build APK(s)**. A debug APK is normally created at `android/app/build/outputs/apk/debug/app-debug.apk`. Rebuild and reinstall the APK after changing the backend URL or bundled web assets.

For a phone connected by USB, enable USB debugging and accept the phone's authorization prompt. From a normal project terminal run `npm run android:usb` to build and install a debug APK, or `npm run android:usb:watch` to rebuild and install after source changes while the terminal stays open. Press Ctrl+C to stop watching. The update preserves the app's data when the installed APK has the same signing key. If multiple devices are connected, set `ANDROID_SERIAL` to choose one. This workflow updates the phone; it does not push changes to GitHub or deploy the website.

## Data and deployment notes

- The repository contains CSV datasets. Larger datasets, local model files, caches, virtual environments, and the SQLite database are excluded by `.gitignore`; local fallback behavior depends on which resources are available.
- The API uses SQLite for several records. Some free hosting services have temporary filesystems, so records stored there may be lost after a restart or deployment. Plan persistent storage before relying on it.
- The current API requires an authentication and authorization review before public deployment; patient records must not be exposed by user identifiers alone. Review Firebase rules and protect sensitive health information as well.
- Free hosting and AI services have usage limits and availability conditions. Verify the chosen service's current free plan and billing settings before deployment.

## Screenshots

Screenshots of the home page, chat, dashboard, and Android app can be added here once available. Use demo accounts and remove personal or medical information before sharing images publicly.

## Safety and limitations

The chatbot's outputs and medication-related logic require independent clinical review. Emergency detection, allergy filtering, translations, and offline fallback are not guaranteed to catch every situation. Do not enter real patient information into a public deployment until its privacy and security controls have been assessed.
