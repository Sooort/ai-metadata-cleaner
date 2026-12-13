package com.aimetadatacleaner.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new DownloadBridge(), "AndroidDownloader");
        }
    }

    private class DownloadBridge {
        @JavascriptInterface
        public String saveBase64File(String base64Data, String rawFilename, String mimeType) {
            byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
            String safeName = (rawFilename == null || rawFilename.isEmpty())
                ? "cleaned_image.png"
                : rawFilename.replaceAll("[^a-zA-Z0-9._-]", "_");
            String safeMime = (mimeType == null || mimeType.isEmpty())
                ? "application/octet-stream"
                : mimeType;

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/AI Metadata Cleaner"
                    );
                    ContentResolver resolver = getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        throw new IllegalStateException("Could not create MediaStore entry.");
                    }
                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out == null) {
                            throw new IllegalStateException("Could not open output stream.");
                        }
                        out.write(bytes);
                    }
                    return "Downloads/AI Metadata Cleaner/" + safeName;
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) {
                        dir = getFilesDir();
                    }
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new IllegalStateException("Could not create downloads directory.");
                    }
                    File outFile = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                    }
                    return outFile.getAbsolutePath();
                }
            } catch (Exception e) {
                throw new RuntimeException(e.getMessage(), e);
            }
        }
    }
}
