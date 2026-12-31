package io.github.kylemcgilvreystar.enginelab;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

/** The phone around the window: shows the app's own files, saves, shares and hands over what is opened with it. It never goes online. */
public class MainActivity extends Activity {
  private static final String HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/";
  private static final int PICK = 1;
  private FrameLayout root;
  private WebView web;
  private ValueCallback<Uri[]> picking;
  private final List<Uri> files = Collections.synchronizedList(new ArrayList<>());
  private volatile String waiting = "";

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
    root = new FrameLayout(this);
    root.setBackgroundColor(0xff0c0d0f);
    root.setOnApplyWindowInsetsListener((v, in) -> {
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        v.setPadding(i.left, i.top, i.right, i.bottom);
        return WindowInsets.CONSUMED;
      }
      v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
      return in.consumeSystemWindowInsets();
    });
    if (android.os.Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
    setContentView(root);
    if (state == null) take(getIntent());
    open();
  }

  private void open() {
    web = new WebView(this);
    web.setBackgroundColor(0xff0c0d0f);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setTextZoom(100);
    web.addJavascriptInterface(new Shell(), "shell");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) { return serve(q.getUrl()); }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) { return !HOST.equals(q.getUrl().getHost()); }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
        root.removeView(v);
        v.destroy();
        open(); // the phone took its memory away: begin anew
        return true;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> to, FileChooserParams how) {
        if (picking != null) picking.onReceiveValue(null);
        picking = to;
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, how.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
        try {
          startActivityForResult(i, PICK);
        } catch (RuntimeException e) {
          picking = null;
          return false;
        }
        return true;
      }
    });
    root.addView(web, new FrameLayout.LayoutParams(-1, -1));
    web.loadUrl(HOME + "index.html");
  }

  /** The app's own files, and the ones that were opened with it. Nothing else exists. */
  private WebResourceResponse serve(Uri u) {
    if (!HOST.equals(u.getHost()) || u.getPath() == null) return none();
    String p = u.getPath().substring(1);
    try {
      if (p.startsWith("incoming/")) {
        InputStream in = getContentResolver().openInputStream(files.get(Integer.parseInt(p.substring(9))));
        return in == null ? none() : new WebResourceResponse("application/octet-stream", null, in);
      }
      if (p.contains("..")) return none();
      String type = p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".wav") ? "audio/wav" : "text/plain";
      return new WebResourceResponse(type, type.startsWith("text") ? "utf-8" : null, getAssets().open("www/" + p));
    } catch (IOException | RuntimeException e) {
      return none();
    }
  }
  private static WebResourceResponse none() { return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0])); }

  // ---- what comes in from other apps
  @SuppressWarnings("deprecation") private void take(Intent i) {
    if (i == null) return;
    Uri u = Intent.ACTION_VIEW.equals(i.getAction()) ? i.getData() : Intent.ACTION_SEND.equals(i.getAction()) ? (Uri) i.getParcelableExtra(Intent.EXTRA_STREAM) : null;
    CharSequence text = Intent.ACTION_SEND.equals(i.getAction()) && u == null ? i.getCharSequenceExtra(Intent.EXTRA_TEXT) : null;
    try {
      if (u != null && "content".equals(u.getScheme())) {
        files.add(u);
        waiting = new JSONObject().put("files", new JSONArray().put(new JSONObject().put("name", nameOf(u)).put("url", HOME + "incoming/" + (files.size() - 1)))).toString();
      } else if (text != null) waiting = new JSONObject().put("text", text.toString()).toString();
    } catch (org.json.JSONException e) { waiting = ""; }
  }
  private String nameOf(Uri u) {
    try (Cursor c = getContentResolver().query(u, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
      if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
    } catch (RuntimeException e) { /* it has no name to tell */ }
    return "file";
  }
  @Override protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    take(i);
    if (!waiting.isEmpty()) web.evaluateJavascript("window.phoneIncoming && phoneIncoming()", null);
  }
  @Override protected void onActivityResult(int what, int result, Intent data) {
    super.onActivityResult(what, result, data);
    if (what != PICK || picking == null) return;
    Uri[] got = null;
    if (result == RESULT_OK && data != null) {
      ClipData c = data.getClipData();
      if (c != null) { got = new Uri[c.getItemCount()]; for (int k = 0; k < got.length; k++) got[k] = c.getItemAt(k).getUri(); }
      else if (data.getData() != null) got = new Uri[] {data.getData()};
    }
    picking.onReceiveValue(got);
    picking = null;
  }

  @SuppressWarnings("deprecation") @Override public void onBackPressed() { web.evaluateJavascript("!!(window.phoneBack && phoneBack())", (r) -> { if (!"true".equals(r)) moveTaskToBack(true); }); }
  private void sleep(boolean on) { web.evaluateJavascript("window.phoneSleep && phoneSleep(" + on + ")", null); }
  @Override protected void onStop() { super.onStop(); sleep(true); web.onPause(); }
  @Override protected void onStart() { super.onStart(); web.onResume(); sleep(false); }
  @Override protected void onDestroy() { root.removeView(web); web.destroy(); super.onDestroy(); }

  /** What the window may ask for. An answer that begins with ! is an error. */
  private class Shell {
    private OutputStream out;
    private Uri file, last;
    private String name = "";

    @JavascriptInterface public synchronized String begin(String n) {
      cancel();
      name = n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", " ").trim();
      if (name.isEmpty()) name = "engine";
      try {
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, name.endsWith(".wav") ? "audio/x-wav" : name.endsWith(".zip") ? "application/zip" : "application/octet-stream");
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Engine Lab");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        file = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        out = file == null ? null : getContentResolver().openOutputStream(file);
        return out == null ? "!This phone would not make the file." : "";
      } catch (IOException | RuntimeException e) { cancel(); return "!The file could not be saved: " + e.getMessage(); }
    }
    @JavascriptInterface public synchronized String write(String part) {
      try { out.write(Base64.decode(part, Base64.DEFAULT)); return ""; } catch (IOException | RuntimeException e) { return "!The file could not be saved: " + e.getMessage(); }
    }
    @JavascriptInterface public synchronized String finish() {
      try {
        out.close();
        out = null;
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        getContentResolver().update(file, v, null, null);
        last = file;
        file = null;
        return "Downloads/Engine Lab/" + nameOf(last);
      } catch (IOException | RuntimeException e) { cancel(); return "!The file could not be saved: " + e.getMessage(); }
    }
    @JavascriptInterface public synchronized void cancel() {
      try { if (out != null) out.close(); } catch (IOException e) { /* it goes anyway */ }
      if (file != null) getContentResolver().delete(file, null, null);
      out = null;
      file = null;
    }
    @JavascriptInterface public String shareSaved() {
      if (last == null) return "!There is nothing to share.";
      Intent i = new Intent(Intent.ACTION_SEND).setType("application/octet-stream").putExtra(Intent.EXTRA_STREAM, last).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      i.setClipData(ClipData.newRawUri("", last));
      return send(i);
    }
    @JavascriptInterface public String shareText(String text) { return send(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)); }
    private String send(Intent i) {
      Intent c = Intent.createChooser(i, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new android.content.ComponentName[] {getComponentName()});
      runOnUiThread(() -> startActivity(c));
      return "";
    }
    @JavascriptInterface public String paste() {
      ClipboardManager m = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
      ClipData c = m == null ? null : m.getPrimaryClip();
      CharSequence t = c == null || c.getItemCount() == 0 ? null : c.getItemAt(0).coerceToText(MainActivity.this);
      return t == null || t.length() == 0 ? "!Nothing is copied yet. Copy Claude's answer first." : t.charAt(0) == '!' ? " " + t : t.toString();
    }
    @JavascriptInterface public String incoming() { String w = waiting; waiting = ""; return w; }
    @JavascriptInterface public void awake(boolean on) {
      runOnUiThread(() -> { if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); });
    }
  }
}
