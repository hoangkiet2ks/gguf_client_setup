package com.aiphoto.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;

@CapacitorPlugin(name = "SharedImages")
public class SharedImages extends Plugin {
    @Override
    protected void handleOnNewIntent(Intent intent) {
        ArrayList<Uri> images;
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            images = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            images = new ArrayList<>();
            images.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
        } else return;
        if (images == null) return;
        JSArray urls = new JSArray();
        for (Uri uri : images) {
            if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null ||
                uri.getAuthority().startsWith(getContext().getPackageName())) continue;
            urls.put(uri.toString());
        }
        JSObject result = new JSObject();
        result.put("urls", urls);
        notifyListeners("images", result, true);
    }
}
