package com.fer.vanguardcut;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VanguardMediaEnginePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
