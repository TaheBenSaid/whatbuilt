# whatbuilt

What was this app built with? Flutter, React Native, Compose, Unity, .NET MAUI and more.

```bash
npx whatbuilt --device
```

Plug in an Android phone with USB debugging on, run that, and you get every installed app with its framework and the file that proves it, plus a summary of the whole phone.

```
  com.example.shop     Flutter            lib/arm64-v8a/libflutter.so
  com.example.bank     React Native       lib/arm64-v8a/libhermes.so
  com.example.notes    Native (Compose)   META-INF/androidx.compose.ui_ui.version
```

## Other ways to run it

```bash
npx whatbuilt app.apk              # an APK, AAB, XAPK or IPA file
npx whatbuilt builds/*.apk         # several files at once
npx whatbuilt --device --all       # include system apps
npx whatbuilt --device --json      # JSON output
npx whatbuilt --device --serial <id>
```

## How it works

An APK or IPA is a zip, and a zip keeps its list of files at the very end. whatbuilt reads only that list (usually a few KB) straight off the phone with `adb`, so scanning 100+ apps takes seconds and nothing gets downloaded. Then it looks for the files each framework ships with, like `libflutter.so`, `libhermes.so` or `libunity.so`.

"Native Android" means no cross-platform engine was found. Release builds often strip the markers that would tell Kotlin from Java, so it doesn't guess.

No dependencies. Node 16+, and `adb` for `--device`.

More of my work: [tahebensaid.dev](https://tahebensaid.dev)
