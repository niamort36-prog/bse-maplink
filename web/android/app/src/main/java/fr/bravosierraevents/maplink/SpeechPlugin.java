package fr.bravosierraevents.maplink;

import android.speech.tts.TextToSpeech;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Annonces vocales (D170) : la voix du téléphone, qu'Android ne donne pas aux pages d'une app. Aucune permission.
 * Le moteur ne démarre qu'à la première phrase.
 */
@CapacitorPlugin(name = "Speech")
public class SpeechPlugin extends Plugin {

    private TextToSpeech tts;
    private boolean ready = false;
    /** Phrases reçues pendant que le moteur démarre. */
    private final List<PluginCall> waiting = new ArrayList<>();

    @PluginMethod
    public synchronized void speak(PluginCall call) {
        if (ready) {
            say(call);
            return;
        }
        waiting.add(call);
        if (tts == null) tts = new TextToSpeech(getContext(), this::started);
    }

    private synchronized void started(int status) {
        ready = status == TextToSpeech.SUCCESS;
        List<PluginCall> calls = new ArrayList<>(waiting);
        waiting.clear();
        for (PluginCall call : calls) {
            if (ready) say(call);
            else call.reject("Pas de voix sur ce téléphone.");
        }
        if (!ready) tts = null; // nouvel essai à la prochaine phrase
    }

    private void say(PluginCall call) {
        String text = call.getString("text", "");
        int lang = tts.setLanguage(Locale.forLanguageTag(call.getString("lang", "fr")));
        if (lang < TextToSpeech.LANG_AVAILABLE || tts.speak(text, TextToSpeech.QUEUE_ADD, null, call.getCallbackId()) != TextToSpeech.SUCCESS) {
            call.reject("Voix absente pour cette langue.");
        } else {
            call.resolve();
        }
    }

    @Override
    protected synchronized void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        tts = null;
        ready = false;
    }
}
