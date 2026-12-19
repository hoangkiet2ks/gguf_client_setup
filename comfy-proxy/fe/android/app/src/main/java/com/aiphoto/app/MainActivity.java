package com.aiphoto.app;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(android.os.Bundle state) {
        registerPlugin(SharedImages.class);
        registerPlugin(DeviceIndex.class);
        registerPlugin(FileTransfers.class);
        if (state != null) setIntent(new android.content.Intent());
        super.onCreate(state);
    }
}
