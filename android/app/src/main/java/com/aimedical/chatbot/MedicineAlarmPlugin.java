package com.aimedical.chatbot;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.auth.FirebaseAuth;
import org.json.JSONObject;

@CapacitorPlugin(name = "MedicineAlarm")
public class MedicineAlarmPlugin extends Plugin {
    @PluginMethod public void signIn(PluginCall call) {
        String token = call.getString("token", "");
        String uid = call.getString("uid", "");
        if (token.isEmpty() || uid.isEmpty()) { call.reject("Missing native session"); return; }
        FirebaseAuth.getInstance().signInWithCustomToken(token).addOnCompleteListener(task -> {
            if (!task.isSuccessful() || task.getResult().getUser() == null || !uid.equals(task.getResult().getUser().getUid())) {
                FirebaseAuth.getInstance().signOut();
                call.reject("Native reminder sign-in failed");
            } else call.resolve();
        });
    }
    @PluginMethod public void sync(PluginCall call) {
        try {
            JSONObject value = new JSONObject();
            value.put("uid", call.getString("uid", ""));
            value.put("reminders", call.getArray("reminders"));
            value.put("history", call.getArray("history"));
            MedicineAlarmReceiver.replace(getContext(), value);
            call.resolve();
        } catch (Exception error) { call.reject("Could not schedule reminders", error); }
    }
    @PluginMethod public void clear(PluginCall call) {
        MedicineAlarmReceiver.cancelAll(getContext());
        FirebaseAuth.getInstance().signOut();
        call.resolve();
    }
}
