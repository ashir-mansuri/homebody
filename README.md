# Homebody

An AI that never leaves home. Homebody chats, finds facts in your files, looks at images and talks, with the Wi-Fi off.

There are two ways to use it:

- **In a browser:** open <https://ashir-mansuri.github.io/homebody/>. There is nothing to install, and it works on a phone too.
- **As a Mac app:** faster, and it can do a little more. See [Install the Mac app](#install-the-mac-app).

![The Homebody window](docs/homebody.png)

## What it does

- **Chat and write.** Questions, emails, translation, code. Chats are saved on your Mac and you can search them.
- **Find one fact in your folders.** Choose folders once, then ask "What is my car insurance policy number?" Homebody searches every file in them, shows the text it found, and opens the file in Finder.
- **Read your files.** Add a file to a chat and ask about it: PDF, Word, Excel, PowerPoint, CSV and text. Scanned PDFs too. Each answer says which pages it read.
- **Look at images.** Drop in a photo or screenshot, or paste one.
- **Talk.** Press the microphone, ask, and pause. It answers aloud.
- **Quick bar.** Press Option + Shift + Space in any app. Or select text, then right-click, Services, Ask Homebody.

## The web app

The AI runs inside the page, on your own device. The website only hands over the files; it never sees what you type.

1. Open the page in Chrome (the fastest) or Safari.
2. Choose an AI and press Download. This happens once. Keep the page open until it finishes.
3. To open it like an app, choose **Install** in Chrome, **Add to Dock** in Safari, or **Add to Home Screen** on a phone. On an iPhone, do this before the download, because the Home Screen app keeps its own copy.

| AI | Download | For |
|---|---|---|
| Small | 0.7 GB | Phones, and short questions |
| Medium | 1.9 GB | Most computers |
| Large | 3.4 GB | Computers with 16 GB of memory. The same AI as in the Mac app |

### The online mode

The web app can also use a stronger AI over the internet, on a free plan. It is off until you press **Online**, and it needs no download.

1. Press **Online**, and follow the link to get a free key from [Google](https://aistudio.google.com/apikey) or [Groq](https://console.groq.com/keys). Do not add a payment method there, so it can never cost anything.
2. Paste the key. It stays in your browser. It is never part of this repository. Do not put it in any file here, because everyone can read them.

- A chat is online from its first message, or not at all. Your folders, your other chats and what you wrote in About you are never sent.
- What you write and add in an online chat goes to that service. On its free plan, Google may use it to improve its products, and people may read it. Keep private papers to the AI on your device.
- Free plans have a daily limit, and the services change it now and then. **Think longer** uses Google's stronger model, which has fewer free answers a day; when they are used up, Homebody goes on with the lighter one.
- Online answers do not include a live web search, so they can still be out of date.

What is different from the Mac app:

- It is slower, because a browser can't use the whole chip. Without a graphics chip it is very slow.
- It can't read scanned PDFs, or .doc and .rtf files.
- Chrome and Edge remember your folders and notice new files. Safari and phones hand over a folder once, so add it again to take in changes.
- Talking works only where the browser can turn speech into text without the internet. Otherwise use the microphone on your keyboard.
- Chats stay in that one browser. Clearing its data for the site deletes the chats and the AI.
- Safari may clear the data of a site you have not opened for a week. The installed app is safe from that.

## Install the Mac app

You need a Mac with an Apple chip, 16 GB of memory, macOS 14 or newer, and about 5 GB of free space.

```bash
git clone https://github.com/ashir-mansuri/homebody.git
cd homebody
bash "Install Homebody.command"
```

The first time, this downloads the AI (3.4 GB). If the download stops, run it again and it carries on. To update, run `git pull` and install again.

There is also a larger AI that knows more, but it is much slower and needs most of the memory of a 16 GB Mac. To add it, run `bash scripts/get-ai.sh careful` (6.6 GB), then choose **Careful** in Settings.

## Is it really offline?

Yes, after the download. You can turn off Wi-Fi and check.

The web app may load only its own files and the AI from Hugging Face, and reach the two services of the online mode, which is off until you switch it on. The browser blocks every other connection. For the Mac app:

- The AI runs inside your Mac. It listens only on the Mac itself, and only answers requests with a key that changes each time the app opens.
- The window is not allowed to connect to anything else, so even a harmful file cannot make it send your text away.
- Speech uses macOS's on-device mode only.
- Files in your folders are read in a separate hidden page that cannot connect to anything.
- Links in answers open in your browser only when you click them.

Chats, and a copy of the text from the folders you choose, are in `~/Library/Application Support/Homebody`. Removing a folder in Homebody deletes its copy. Homebody does not encrypt these, so turn on FileVault if other people can reach your Mac.

## What to expect

- It is a small model (4 billion parameters in the Mac app). It is good at writing, explaining and reading what you give it. It makes more mistakes than the large online ones, and it knows nothing recent. Check anything important.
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
| `index.html`, `sw.js`, `site/` | The web app: the same interface, with the AI, the folder index and the PDF reader running in the browser |
| `scripts/` | Building the Mac app, and downloading the AI with its checksums |
| `tests/` | Tests that use the interface like a person would |

The engine is [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT licence). In the browser it runs through [wllama](https://github.com/ngxson/wllama); `site/lib/README.md` lists everything the web app includes. The models are Qwen3.5 [0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B), [2B](https://huggingface.co/Qwen/Qwen3.5-2B), [4B](https://huggingface.co/Qwen/Qwen3.5-4B) and [9B](https://huggingface.co/Qwen/Qwen3.5-9B) (Apache 2.0 licence), in the compressed versions by [Unsloth](https://huggingface.co/unsloth). Neither is stored in this repository.

To run the tests, install Google Chrome and Poppler, then:

```bash
pip install playwright pillow openpyxl python-docx python-pptx reportlab
bash scripts/test.sh
```

The web app's tests need a small chat model at `build/test-model.gguf`, and are left out without one.

## Remove it

Delete Homebody from the Applications folder in your home folder, and delete `~/Library/Application Support/Homebody`.

MIT licence.
