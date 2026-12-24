package fr.bravosierraevents.maplink;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MobileNetworkPlugin.class); // avant super.onCreate, qui crée le pont
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
