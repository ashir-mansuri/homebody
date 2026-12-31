# Homebody

An AI that never leaves home. Homebody is a Mac app that chats, finds facts in your files, looks at images and talks, with the Wi-Fi off.

![The Homebody window](docs/homebody.png)

## What it does

- **Chat and write.** Questions, emails, translation, code. Chats are saved on your Mac and you can search them.
- **Find one fact in your folders.** Choose folders once, then ask "What is my car insurance policy number?" Homebody searches every file in them, shows the text it found, and opens the file in Finder.
- **Read your files.** Add a file to a chat and ask about it: PDF, Word, Excel, PowerPoint, CSV and text. Scanned PDFs too. Each answer says which pages it read.
- **Look at images.** Drop in a photo or screenshot, or paste one.
- **Talk.** Press the microphone, ask, and pause. It answers aloud.
- **Quick bar.** Press Option + Shift + Space in any app. Or select text, then right-click, Services, Ask Homebody.

## Install

You need a Mac with an Apple chip, 16 GB of memory, macOS 14 or newer, and about 5 GB of free space.

```bash
git clone https://github.com/ashir-mansuri/homebody.git
cd homebody
bash "Install Homebody.command"
```

The first time, this downloads the AI (3.4 GB). If the download stops, run it again and it carries on. To update, run `git pull` and install again.

There is also a larger AI that knows more, but it is much slower and needs most of the memory of a 16 GB Mac. To add it, run `bash scripts/get-ai.sh careful` (6.6 GB), then choose **Careful** in Settings.

Homebody is a Mac app, not a website, so it cannot run on GitHub Pages. The AI needs your Mac's own chip and memory.

## Is it really offline?

Yes, after the install. You can turn off Wi-Fi and check.

- The AI runs inside your Mac. It listens only on the Mac itself, and only answers requests with a key that changes each time the app opens.
- The window is not allowed to connect to anything else, so even a harmful file cannot make it send your text away.
- Speech uses macOS's on-device mode only.
- Files in your folders are read in a separate hidden page that cannot connect to anything.
- Links in answers open in your browser only when you click them.

Chats, and a copy of the text from the folders you choose, are in `~/Library/Application Support/Homebody`. Removing a folder in Homebody deletes its copy. Homebody does not encrypt these, so turn on FileVault if other people can reach your Mac.

## What to expect

- It is a small model (4 billion parameters). It is good at writing, explaining and reading what you give it. It makes more mistakes than the large online ones, and it knows nothing recent. Check anything important.
- Speed depends on your Mac. Low Power Mode, a full memory and an empty battery make it slower.
- Long files take time. For a normal question, Homebody finds the passages that match and reads only those. "Read the whole file" is slower and more complete.
- Folder search looks for words, not meaning. The AI adds other words for the same thing, but it can still miss a file that says it very differently.
- If an answer has a number that is not in the text that was found, Homebody says so. Open the source to be sure.
- Folder search leaves out hidden files, app packages, files over 150 MB, and files that are only in iCloud. It reads images only if you switch that on.
- For Excel and CSV files, the totals, averages and totals per group are worked out by the app and not by the AI. Other sums can be wrong.
- After ten quiet minutes the AI leaves memory. The next question takes a few seconds longer.
- Talking works in the languages your Mac can hear offline. Settings shows the list.

## How it is made

| Folder | What is in it |
|---|---|
| `mac/` | The app itself in Swift: windows, shortcut, folder index (SQLite), PDF and scan reading, speech, and starting the engine |
| `web/` | The interface, file reading and search, in plain JavaScript with no libraries |
| `scripts/` | Building the app, and downloading the AI with its checksums |
| `tests/` | Tests that use the interface like a person would |

The engine is [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT licence). The models are [Qwen3.5 4B](https://huggingface.co/Qwen/Qwen3.5-4B) and [9B](https://huggingface.co/Qwen/Qwen3.5-9B) (Apache 2.0 licence), in the compressed versions by [Unsloth](https://huggingface.co/unsloth). Neither is stored in this repository.

To run the tests, install Google Chrome and Poppler, then:

```bash
pip install playwright pillow openpyxl python-docx python-pptx reportlab
bash scripts/test.sh
```

## Remove it

Delete Homebody from the Applications folder in your home folder, and delete `~/Library/Application Support/Homebody`.

MIT licence.
