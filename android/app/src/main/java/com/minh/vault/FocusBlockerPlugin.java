package com.minh.vault;

import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.util.HashSet;
import java.util.Set;

/**
 * Native Capacitor bridge stub for Focus Shield distraction blocking on Android.
 * Inspects Accessibility Services & Usage Access permissions, opens system
 * settings to grant access, persists active blocklist state in SharedPreferences,
 * and exposes a lightweight foreground monitor hook to return to Nexus.
 */
@CapacitorPlugin(name = "NexusFocusBlocker")
public class FocusBlockerPlugin extends Plugin {
    private static final String PREFS_NAME = "nexus_focus_blocker";
    private static final String KEY_ACTIVE = "active";
    private static final String KEY_BLOCKLIST = "blocklist";
    private static final String KEY_END_TIME_MS = "endTimeMs";
    private static final long CHECK_INTERVAL_MS = 2500L;

    private final Handler monitorHandler = new Handler(Looper.getMainLooper());
    private Runnable monitorRunnable;

    private boolean isUsageAccessGranted(Context context) {
        try {
            AppOpsManager appOps = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode = appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.getPackageName()
            );
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isAccessibilityGranted(Context context) {
        try {
            String enabledServices = Settings.Secure.getString(
                context.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (TextUtils.isEmpty(enabledServices)) return false;
            String pkg = context.getPackageName();
            for (String service : enabledServices.split(":")) {
                if (service != null && service.toLowerCase().contains(pkg.toLowerCase())) {
                    return true;
                }
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    private JSObject buildPermissionPayload(Context context) {
        boolean usageGranted = isUsageAccessGranted(context);
        boolean accessibilityGranted = isAccessibilityGranted(context);
        boolean granted = usageGranted || accessibilityGranted;

        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("status", granted ? "granted" : "prompt");
        ret.put("usageAccessGranted", usageGranted);
        ret.put("accessibilityGranted", accessibilityGranted);
        return ret;
    }

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private void cancelMonitor() {
        if (monitorRunnable != null) {
            monitorHandler.removeCallbacks(monitorRunnable);
            monitorRunnable = null;
        }
    }

    private void bringNexusToFront(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }

    @PluginMethod
    public void hasPermissions(PluginCall call) {
        call.resolve(buildPermissionPayload(getContext()));
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        Context context = getContext();
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception primaryError) {
            try {
                Intent fallback = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
            } catch (Exception ignored) {
                // Device restricts direct settings deep-links
            }
        }
        call.resolve(buildPermissionPayload(context));
    }

    @PluginMethod
    public void startBlocking(PluginCall call) {
        JSArray rawList = call.getArray("blocklist", new JSArray());
        Long endTimeMs = call.hasOption("endTimeMs") && !call.getData().isNull("endTimeMs")
            ? call.getLong("endTimeMs")
            : null;

        Set<String> blockedSet = new HashSet<>();
        JSONArray stored = new JSONArray();
        for (int i = 0; i < rawList.length(); i++) {
            String item = rawList.optString(i, "").trim().toLowerCase();
            if (!item.isEmpty()) {
                blockedSet.add(item);
                stored.put(item);
            }
        }

        SharedPreferences.Editor editor = getPrefs().edit();
        editor.putBoolean(KEY_ACTIVE, true);
        editor.putString(KEY_BLOCKLIST, stored.toString());
        if (endTimeMs != null) {
            editor.putLong(KEY_END_TIME_MS, endTimeMs);
        } else {
            editor.remove(KEY_END_TIME_MS);
        }
        editor.apply();

        // Lightweight foreground-monitor stub: checks session expiry and exposes
        // the hook where an AccessibilityService/UsageStatsManager listener calls
        // bringNexusToFront(context) when a blocked package enters the foreground.
        cancelMonitor();
        final Context appContext = getContext().getApplicationContext();
        monitorRunnable = new Runnable() {
            @Override
            public void run() {
                SharedPreferences prefs = getPrefs();
                if (!prefs.getBoolean(KEY_ACTIVE, false)) {
                    return;
                }
                long savedEnd = prefs.getLong(KEY_END_TIME_MS, -1L);
                if (savedEnd > 0L && System.currentTimeMillis() >= savedEnd) {
                    prefs.edit().putBoolean(KEY_ACTIVE, false).apply();
                    return;
                }
                // Hook point: when wired to UsageStatsManager / AccessibilityService,
                // compare foreground package against `blockedSet` and call:
                //   bringNexusToFront(appContext);
                if (false && appContext != null && !blockedSet.isEmpty()) {
                    bringNexusToFront(appContext);
                }
                monitorHandler.postDelayed(this, CHECK_INTERVAL_MS);
            }
        };
        monitorHandler.postDelayed(monitorRunnable, CHECK_INTERVAL_MS);

        JSObject ret = new JSObject();
        ret.put("active", true);
        ret.put("blockedCount", blockedSet.size());
        ret.put("message", "Android Focus Shield session active.");
        call.resolve(ret);
    }

    @PluginMethod
    public void stopBlocking(PluginCall call) {
        cancelMonitor();
        getPrefs().edit()
            .putBoolean(KEY_ACTIVE, false)
            .remove(KEY_BLOCKLIST)
            .remove(KEY_END_TIME_MS)
            .apply();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        cancelMonitor();
        super.handleOnDestroy();
    }
}
