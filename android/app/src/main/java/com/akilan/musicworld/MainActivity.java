package com.akilan.musicworld;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.akilan.musicworld.plugin.NativeAudioPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeAudioPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    public void onResume() {
        super.onResume();
        NativeAudioPlugin.onAppResumed(this);
    }

    @Override
    public void onStop() {
        super.onStop();
        NativeAudioPlugin.onAppMovedToBackground(this);
    }
}
