"""Builds phone/Front-Desk.apk with the Android tools that are already on this PC. No Gradle, no downloads. See README.md here.
A phone that has the app offers the new one by itself, when the number in `version` is higher.   build.py [next]"""
import os
import re
import secrets
import subprocess
import sys
import zipfile
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
SDK = Path(os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or Path(os.environ.get("LOCALAPPDATA") or Path.home(), "Android/Sdk"))


def newest(folder, need, at_least):
    """The newest version in a folder of the Android SDK that has the file we need."""
    hits = [(tuple(int(x) for x in re.findall(r"\d+", p.name)), p) for p in folder.glob("*") if (p / need).exists()]
    hits = [h for h in hits if h[0] and h[0][0] >= at_least]
    if not hits:
        raise SystemExit(f"Not found: {folder} with {need}, version {at_least} or newer. Install it with Android Studio's SDK manager, or set ANDROID_HOME")
    return max(hits)[1]


def java():
    here = [Path(os.environ["JAVA_HOME"], "bin")] if os.environ.get("JAVA_HOME") else []
    here += [Path(p).parent for p in [shutil.which("javac")] if p]
    here += sorted(Path("C:/Program Files/Java").glob("jdk*/bin"), reverse=True) + [Path("C:/Program Files/Android/Android Studio/jbr/bin")]
    for p in here:
        if (p / "javac.exe").exists() and (p / "keytool.exe").exists():
            return p
    raise SystemExit("No Java development kit was found (17 or newer). Install one, or set JAVA_HOME")


TOOLS, ANDROID, JAVA = newest(SDK / "build-tools", "aapt2.exe", 35), newest(SDK / "platforms", "android.jar", 35) / "android.jar", java()
OUT, KEY = HERE / "build", HERE / "signing"


def run(*a):
    r = subprocess.run([str(x) for x in a], cwd=HERE, capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=0x08000000)
    if r.returncode:
        raise SystemExit(r.stdout + r.stderr)


n = int((HERE / "version").read_text() if (HERE / "version").exists() else 1) + ("next" in sys.argv)
(HERE / "version.new").write_text(str(n))
shutil.rmtree(OUT, ignore_errors=True)
for f in ("work.js", "work.css", "board.js", "style.css"):    # the board and the live view are the same as in the window
    shutil.copy(HERE.parent / "board/web" / f, HERE / "assets" / f)
for d in ("classes", "gen", "dex", "sdk"):
    (OUT / d).mkdir(parents=True)
shutil.copy(ANDROID, OUT / "sdk/android.jar")         # aapt2 cannot read a path with an accent in it
shutil.copytree(TOOLS, OUT / "tools", ignore=lambda d, f: [x for x in f if not (x.startswith(("aapt2", "zipalign", "libwinpthread", "lib")) )] if Path(d) == TOOLS else [])
jar, t = OUT / "sdk/android.jar", OUT / "tools"
run(t / "aapt2.exe", "compile", "--dir", "res", "-o", "build/res.zip")
run(t / "aapt2.exe", "link", "-o", "build/base.apk", "-I", "build/sdk/android.jar", "--manifest", "AndroidManifest.xml", "-A", "assets", "--java", "build/gen",
    "--version-code", n, "--version-name", f"1.{n}", "--replace-version", "build/res.zip")
run(JAVA / "javac.exe", "-encoding", "UTF-8", "--release", "17", "-Xlint:-options", "-classpath", jar, "-d", OUT / "classes", *HERE.glob("src/**/*.java"), *OUT.glob("gen/**/*.java"))
run(JAVA / "java.exe", "-cp", t / "lib/d8.jar", "com.android.tools.r8.D8", "--release", "--lib", jar, "--min-api", "30", "--output", OUT / "dex", *OUT.glob("classes/**/*.class"))
with zipfile.ZipFile(OUT / "base.apk", "a", zipfile.ZIP_DEFLATED) as z:
    z.write(OUT / "dex/classes.dex", "classes.dex")
run(t / "zipalign.exe", "-f", "4", "build/base.apk", "build/aligned.apk")
KEY.mkdir(exist_ok=True)
word, store = KEY / "word", KEY / "key.p12"
if not store.exists():                                # made once. Keep the folder: a phone refuses an update signed with another key
    word.write_text(secrets.token_urlsafe(24))
    run(JAVA / "keytool.exe", "-genkeypair", "-storetype", "PKCS12", "-keystore", store, "-storepass:file", word, "-alias", "front-desk", "-dname", "CN=Front Desk",
        "-keyalg", "EC", "-groupname", "secp256r1", "-validity", "12000")
run(JAVA / "java.exe", "-jar", t / "lib/apksigner.jar", "sign", "--ks", store, "--ks-pass", f"file:{word}", "--out", "Front-Desk.new", "build/aligned.apk")
(HERE / "Front-Desk.new").replace(HERE / "Front-Desk.apk")
(HERE / "version.new").replace(HERE / "version")
(HERE / "Front-Desk.new.idsig").unlink(missing_ok=True)
shutil.rmtree(OUT)
print("Front-Desk.apk, version", n, (HERE / "Front-Desk.apk").stat().st_size, "bytes")
