package com.brewguide.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BrewGuideExternalLinks")
public final class BrewGuideExternalLinksPlugin extends Plugin {
  @PluginMethod
  public void open(PluginCall call) {
    Uri uri = Uri.parse(call.getString("url", ""));
    if (!("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))
        || uri.getHost() == null) {
      call.reject("Invalid web link");
      return;
    }
    try {
      getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
      call.resolve();
    } catch (ActivityNotFoundException | SecurityException error) {
      call.reject("Unable to open the system browser", error);
    }
  }
}
