#!/bin/bash
# Double-click to install Homebody. Run it again to update.
cd "$(dirname "$0")" || exit 1
mkdir -p build
exec > >(tee build/install.log) 2>&1

stop() { echo; echo "$1"; echo "You can close this window."; exit 1; }
[ "$(uname -m)" = arm64 ] || stop "Homebody needs a Mac with an Apple chip (M1 or newer)."
[ "$(sw_vers -productVersion | cut -d . -f 1)" -ge 14 ] || stop "Homebody needs macOS 14 or newer."
[ "$(( $(sysctl -n hw.memsize) / 1073741824 ))" -ge 16 ] || stop "Homebody needs 16 GB of memory. This Mac has less."
if ! xcode-select -p >/dev/null 2>&1; then
  xcode-select --install
  stop "Apple's free Command Line Tools are needed first. Finish the window that just opened, then run this again."
fi
caffeinate -i -w $$ &

echo "Step 1 of 3: building the app"
until bash scripts/build.sh; do
  echo
  echo "The build stopped on the error above. It is saved in build/install.log."
  echo "Leave this window open and it tries again when the code changes, or close it to stop."
  mark="$(mktemp)"
  until [ -n "$(find mac web Support scripts -newer "$mark" -type f -print -quit)" ]; do sleep 2; done
  sleep 3
done

echo
echo "Step 2 of 3: getting the AI (3.4 GB, once only)"
bash scripts/get-ai.sh || stop "The AI is not complete yet."

echo
echo "Step 3 of 3: testing it, offline. A Homebody window opens and closes by itself"
osascript -e 'tell application id "io.github.ashir-mansuri.homebody" to quit' >/dev/null 2>&1
for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -x Homebody >/dev/null || break; sleep 0.5; done
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/Homebody.app"
ditto build/Homebody.app "$HOME/Applications/Homebody.app"
rm -rf build/check
mkdir -p build/check/papers
echo "Motor cover for a Honda. Policy number KX-4471-09. Premium 12,480 rupees. Renewal on 14 March 2027." > "build/check/papers/CarInsurance 2026.txt"
echo "The tenant pays 1,850 dollars on the first day of each month. Notice is 60 days." > build/check/papers/lease.txt
echo "Health cover for the family. Policy number HL-2093-55. Call the office for claims." > build/check/papers/health.txt
printf 'Item,Qty\nYoga mat,120\nKettlebell,45\n' > build/check/papers/stock.csv
"$HOME/Applications/Homebody.app/Contents/MacOS/Homebody" --check build/check
cp "$HOME/Library/Application Support/Homebody/engine.log" build/check/engine.log 2>/dev/null
cat build/check/check.json 2>/dev/null || echo "The test did not finish."
open "$HOME/Applications/Homebody.app"
echo
echo "Install finished. Homebody is in the Applications folder of your home folder. You can close this window."
