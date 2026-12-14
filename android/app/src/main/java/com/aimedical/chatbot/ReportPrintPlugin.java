package com.aimedical.chatbot;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ReportPrint")
public class ReportPrintPlugin extends Plugin {
    private WebView printView;

    @PluginMethod
    public void print(PluginCall call) {
        String html = call.getString("html");
        if (html == null || html.isEmpty() || html.length() > 500000) {
            call.reject("Report is empty or too long to print.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                printView = new WebView(getActivity());
                printView.getSettings().setJavaScriptEnabled(false);
                printView.getSettings().setAllowFileAccess(false);
                printView.getSettings().setBlockNetworkLoads(true);
                printView.setWebViewClient(new WebViewClient() {
                    private boolean started;
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        if (started) return;
                        started = true;
                        try {
                            PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                            if (manager == null) { call.reject("Print service is unavailable."); return; }
                            manager.print("AI consultation report", view.createPrintDocumentAdapter("AI consultation report"), new PrintAttributes.Builder().build());
                            call.resolve();
                        } catch (Exception e) { call.reject("Could not open the print service.", e); }
                    }
                });
                printView.loadDataWithBaseURL("about:blank", html, "text/html", "UTF-8", null);
            } catch (Exception e) { call.reject("Could not prepare the report.", e); }
        });
    }
}
