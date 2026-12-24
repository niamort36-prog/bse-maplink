package fr.bravosierraevents.maplink;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.os.Build;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyDisplayInfo;
import android.telephony.TelephonyManager;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Réseau en cours, tel que le téléphone l'affiche (D136) : « wifi », « none », ou la génération (« EDGE », « 4G », « 5G »…).
 * Seule permission : ACCESS_NETWORK_STATE (accordée d'office). Ni numéro, ni opérateur, ni antenne.
 */
@CapacitorPlugin(name = "MobileNetwork")
public class MobileNetworkPlugin extends Plugin {

    /** 5G posée sur une antenne 4G (le cas courant) : le type de réseau dit « LTE », seul l'affichage dit 5G. */
    private volatile boolean nr = false;
    private Object displayCallback;

    @PluginMethod
    public void get(PluginCall call) {
        if (displayCallback == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) listenDisplay();
        JSObject r = new JSObject();
        r.put("network", current());
        call.resolve(r);
    }

    // NetworkInfo est déprécié, mais TelephonyManager.getDataNetworkType exigerait la permission « Téléphone ».
    @SuppressWarnings("deprecation")
    private String current() {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkInfo info = cm == null ? null : cm.getActiveNetworkInfo();
        if (info == null || !info.isConnected()) return "none";
        if (info.getType() == ConnectivityManager.TYPE_WIFI) return "wifi";
        if (info.getType() != ConnectivityManager.TYPE_MOBILE) return "other";
        switch (info.getSubtype()) {
            case TelephonyManager.NETWORK_TYPE_GPRS:
                return "GPRS";
            case TelephonyManager.NETWORK_TYPE_EDGE:
                return "EDGE";
            case TelephonyManager.NETWORK_TYPE_GSM:
            case TelephonyManager.NETWORK_TYPE_CDMA:
            case TelephonyManager.NETWORK_TYPE_1xRTT:
                return "2G";
            case TelephonyManager.NETWORK_TYPE_HSDPA:
            case TelephonyManager.NETWORK_TYPE_HSUPA:
            case TelephonyManager.NETWORK_TYPE_HSPA:
                return "H";
            case TelephonyManager.NETWORK_TYPE_HSPAP:
                return "H+";
            case TelephonyManager.NETWORK_TYPE_UMTS:
            case TelephonyManager.NETWORK_TYPE_TD_SCDMA:
            case TelephonyManager.NETWORK_TYPE_EVDO_0:
            case TelephonyManager.NETWORK_TYPE_EVDO_A:
            case TelephonyManager.NETWORK_TYPE_EVDO_B:
            case TelephonyManager.NETWORK_TYPE_EHRPD:
                return "3G";
            case TelephonyManager.NETWORK_TYPE_LTE:
            case 19: // LTE_CA, constante cachée du SDK
                return nr ? "5G" : "4G";
            case TelephonyManager.NETWORK_TYPE_NR:
                return "5G";
            default:
                return "cellular";
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private void listenDisplay() {
        DisplayListener listener = new DisplayListener();
        displayCallback = listener;
        try {
            telephony().registerTelephonyCallback(getContext().getMainExecutor(), listener);
        } catch (RuntimeException e) {
            // Refusé par le téléphone : une 5G sur antenne 4G s'affichera « 4G ».
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private TelephonyManager telephony() {
        TelephonyManager tm = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
        return tm.createForSubscriptionId(SubscriptionManager.getDefaultDataSubscriptionId());
    }

    @Override
    protected void handleOnDestroy() {
        if (displayCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                telephony().unregisterTelephonyCallback((TelephonyCallback) displayCallback);
            } catch (RuntimeException e) {
                // Jamais enregistré.
            }
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private class DisplayListener extends TelephonyCallback implements TelephonyCallback.DisplayInfoListener {

        @Override
        public void onDisplayInfoChanged(TelephonyDisplayInfo info) {
            int o = info.getOverrideNetworkType();
            nr = o == TelephonyDisplayInfo.OVERRIDE_NETWORK_TYPE_NR_NSA || o == TelephonyDisplayInfo.OVERRIDE_NETWORK_TYPE_NR_ADVANCED;
        }
    }
}
