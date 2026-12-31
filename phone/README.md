# The phone app

<img src="../docs/media/phone.jpg" width="300" alt="The board on a phone, held upright: Needs you first, the other stages below">

The board with the flying agents, today, the dispatcher, your projects, and notifications you can answer. Upright, the stages stand below each other, Needs you first, and fold when you press their titles; New card is in the middle of the bar. Android 11 or newer. It talks
straight to your PC; there is no server or push service in between, so the PC has to be on.

## Build it

You need the Android SDK (build-tools and a platform, version 35 or newer; Android Studio installs both) and a Java development kit, 17 or newer.
`ANDROID_HOME` and `JAVA_HOME` are used when they are set. Nothing is downloaded.

```powershell
python phone\build.py
```

This makes `phone\Front-Desk.apk` and, once, a signing key in `phone\signing`. **Keep that folder**: a phone refuses an update that was signed with
another key. `python phone\build.py next` makes a new version, and the app offers it by itself.

## Connect it

Phone on the same Wi-Fi. In the window press Phone, then Connect a phone, scan the code, install the app, go back to the page and press Connect. The code
works once, for 15 minutes. The app comes from your PC and not from a store, so Android asks whether the browser may install it.

Away from home it needs a private network between phone and PC, such as Tailscale on both. The ports and what the phone may do are in [SECURITY.md](../SECURITY.md).

## Not tested

The picture above shows the app's page in a browser with the demo's data, not a photo of a phone. The app was used on one phone with a recent Android. Other makers' battery savers may close its connection; allow it to run in the background.
