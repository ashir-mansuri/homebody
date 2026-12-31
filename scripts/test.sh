#!/bin/bash
# Runs every test. Needs Google Chrome, Poppler, and: pip install playwright pillow openpyxl python-docx python-pptx reportlab
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp mac/FileIndex.swift tests/swift/main.swift "$work"
{ echo "import Foundation"; sed -n '/^struct Problem/,$p' mac/Chats.swift; } > "$work/Problem.swift"
swiftc -O -swift-version 5 "$work"/*.swift -o build/index-test
build/index-test
cd tests
python3 -m unittest
