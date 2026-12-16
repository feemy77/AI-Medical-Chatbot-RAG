package com.aimedical.chatbot;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReportPrintPlugin.class);
        registerPlugin(MedicineAlarmPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
