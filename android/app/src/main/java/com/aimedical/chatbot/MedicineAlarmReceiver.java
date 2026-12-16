package com.aimedical.chatbot;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import android.os.Handler;
import android.os.Looper;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.Source;
import java.util.concurrent.atomic.AtomicBoolean;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Local alarms continue while the app is closed; data is stored on this phone. */
public final class MedicineAlarmReceiver extends BroadcastReceiver {
    static final String PREFS = "medassist_reminder_alarms";
    static final String STATE = "state";
    private static final String ACTION = "com.aimedical.chatbot.MEDICINE_ALARM";

    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static String today() { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()); }
    private static int alarmId(String uid, String id) { return ((uid + ":" + id).hashCode() & 0x7fffffff) | 1; }
    private static PendingIntent alarmIntent(Context context, String uid, String id) {
        Intent intent = new Intent(context, MedicineAlarmReceiver.class).setAction(ACTION).putExtra("uid", uid).putExtra("id", id);
        return PendingIntent.getBroadcast(context, alarmId(uid, id), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private static JSONObject state(Context context) {
        try { return new JSONObject(prefs(context).getString(STATE, "{}")); }
        catch (Exception error) { return new JSONObject(); }
    }
    private static boolean marked(JSONArray history, String id) {
        for (int i = 0; i < history.length(); i++) {
            JSONObject record = history.optJSONObject(i);
            if (record != null && id.equals(record.optString("reminderId")) && today().equals(record.optString("date")) &&
                ("taken".equals(record.optString("status")) || "skipped".equals(record.optString("status")))) return true;
        }
        return false;
    }
    static void cancelAll(Context context) {
        JSONObject old = state(context);
        JSONArray reminders = old.optJSONArray("reminders");
        String uid = old.optString("uid");
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (reminders != null) for (int i = 0; i < reminders.length(); i++) {
            JSONObject item = reminders.optJSONObject(i);
            if (item != null) {
                String id = item.optString("id");
                alarms.cancel(alarmIntent(context, uid, id));
                notifications.cancel(alarmId(uid, id));
            }
        }
        prefs(context).edit().remove(STATE).apply();
    }
    static void replace(Context context, JSONObject replacement) {
        cancelAll(context);
        prefs(context).edit().putString(STATE, replacement.toString()).apply();
        scheduleAll(context);
    }
    static void scheduleAll(Context context) {
        JSONObject saved = state(context);
        JSONArray reminders = saved.optJSONArray("reminders");
        if (reminders == null) return;
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject item = reminders.optJSONObject(i);
            if (item != null) schedule(context, saved, item);
        }
    }
    private static void schedule(Context context, JSONObject saved, JSONObject item) {
        String uid = saved.optString("uid"), id = item.optString("id"), text = item.optString("time");
        if (uid.isEmpty() || id.isEmpty() || !item.optBoolean("active", true) || !text.matches("\\d{2}:\\d{2}")) return;
        int hour = Integer.parseInt(text.substring(0, 2)), minute = Integer.parseInt(text.substring(3));
        if (hour > 23 || minute > 59) return;
        JSONArray history = saved.optJSONArray("history");
        if (history == null) history = new JSONArray();
        boolean delivered = today().equals(prefs(context).getString("delivered:" + uid + ":" + id, ""));
        long next = ReminderTime.next(System.currentTimeMillis(), hour, minute, marked(history, id), delivered);
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent intent = alarmIntent(context, uid, id);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarms.canScheduleExactAlarms()) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent);
            else alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent);
        } catch (SecurityException error) { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent); }
    }
    @Override public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) { scheduleAll(context); return; }
        String uid = intent.getStringExtra("uid"), id = intent.getStringExtra("id");
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (uid == null || id == null || user == null || !uid.equals(user.getUid())) {
            deliver(context, uid, id, null, null);
            return;
        }
        String day = today();
        PendingResult pending = goAsync();
        AtomicBoolean finished = new AtomicBoolean(false);
        Runnable offline = () -> {
            if (finished.compareAndSet(false, true)) {
                try { deliver(context, uid, id, day, null); } finally { pending.finish(); }
            }
        };
        new Handler(Looper.getMainLooper()).postDelayed(offline, 8000);
        FirebaseFirestore.getInstance().collection("profiles").document(uid)
            .collection("reminderHistory").document(id + "_" + day).get(Source.SERVER)
            .addOnCompleteListener(task -> {
                if (!finished.compareAndSet(false, true)) return;
                try {
                    String status = task.isSuccessful() && task.getResult() != null ? task.getResult().getString("status") : null;
                    deliver(context, uid, id, day, status);
                } finally { pending.finish(); }
            });
    }
    private static void deliver(Context context, String uid, String id, String checkedDay, String remoteStatus) {
        JSONObject saved = state(context);
        if (uid == null || id == null || !uid.equals(saved.optString("uid"))) return;
        JSONArray reminders = saved.optJSONArray("reminders"), history = saved.optJSONArray("history");
        if (reminders == null) return;
        if (history == null) history = new JSONArray();
        if (today().equals(checkedDay) && ("taken".equals(remoteStatus) || "skipped".equals(remoteStatus))) {
            try {
                JSONObject entry = new JSONObject().put("reminderId", id).put("date", checkedDay).put("status", remoteStatus);
                history.put(entry);
                saved.put("history", history);
                prefs(context).edit().putString(STATE, saved.toString()).apply();
                ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(alarmId(uid, id));
            } catch (Exception ignored) { }
        }
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject item = reminders.optJSONObject(i);
            if (item == null || !id.equals(item.optString("id")) || !item.optBoolean("active", true)) continue;
            if (!marked(history, id)) {
                NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.createNotificationChannel(new NotificationChannel("medicine_reminders", "Medicine reminders", NotificationManager.IMPORTANCE_DEFAULT));
                Intent launch = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent open = PendingIntent.getActivity(context, alarmId(uid, id), launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                try { manager.notify(alarmId(uid, id), new NotificationCompat.Builder(context, "medicine_reminders")
                    .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Medicine reminder")
                    .setContentText("Open MedAssist to review your reminder.").setContentIntent(open).setAutoCancel(true).build()); }
                catch (SecurityException ignored) { }
                prefs(context).edit().putString("delivered:" + uid + ":" + id, today()).apply();
            }
            schedule(context, saved, item);
        }
    }
}
