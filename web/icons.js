// The line icons, used as <svg><use href="#i-name"/></svg>
document.body.insertAdjacentHTML('afterbegin', `<svg width="0" height="0" aria-hidden="true" style="position:absolute">
  <defs>
    <symbol id="i-menu" viewBox="0 0 20 20"><path d="M3.5 6.5h13M3.5 13.5h9"/></symbol>
    <symbol id="i-globe" viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.7"/><path d="M3.3 10h13.4M10 3.3c2 2 2.9 4.2 2.9 6.7s-.9 4.7-2.9 6.7c-2-2-2.9-4.2-2.9-6.7s.9-4.7 2.9-6.7z"/></symbol>
    <symbol id="i-new" viewBox="0 0 20 20"><path d="M10.5 3.5H6A2.5 2.5 0 0 0 3.5 6v8A2.5 2.5 0 0 0 6 16.5h8a2.5 2.5 0 0 0 2.5-2.5V9.5"/><path d="m9 11 .6-2.4 6.2-6.2a1.2 1.2 0 0 1 1.8 1.8l-6.2 6.2z"/></symbol>
    <symbol id="i-search" viewBox="0 0 20 20"><circle cx="8.8" cy="8.8" r="5"/><path d="m12.5 12.5 4 4"/></symbol>
    <symbol id="i-gear" viewBox="0 0 20 20"><path d="M3.5 6.5h7M14.5 6.5h2M3.5 13.5h2M9.5 13.5h7"/><circle cx="12.5" cy="6.5" r="2"/><circle cx="7.5" cy="13.5" r="2"/></symbol>
    <symbol id="i-plus" viewBox="0 0 20 20"><path d="M10 4v12M4 10h12"/></symbol>
    <symbol id="i-mic" viewBox="0 0 20 20"><rect x="7.5" y="2.5" width="5" height="9" rx="2.5"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5"/></symbol>
    <symbol id="i-send" viewBox="0 0 20 20"><path d="M10 16V4.5M5 9.2l5-5 5 5"/></symbol>
    <symbol id="i-stop" viewBox="0 0 20 20"><rect x="5.5" y="5.5" width="9" height="9" rx="1.8" fill="currentColor"/></symbol>
    <symbol id="i-copy" viewBox="0 0 20 20"><rect x="7" y="7" width="9.5" height="9.5" rx="2"/><path d="M13 7V5.5a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V11a2 2 0 0 0 2 2H7"/></symbol>
    <symbol id="i-check" viewBox="0 0 20 20"><path d="m4.5 10.5 3.7 3.7 7.3-8"/></symbol>
    <symbol id="i-speak" viewBox="0 0 20 20"><path d="M3.5 8v4h2.7L10 15.5v-11L6.2 8zM13 7.5a3.5 3.5 0 0 1 0 5M15.2 5a7 7 0 0 1 0 10"/></symbol>
    <symbol id="i-again" viewBox="0 0 20 20"><path d="M15.8 8A6.2 6.2 0 1 0 16.2 11"/><path d="M16.3 4v4h-4"/></symbol>
    <symbol id="i-edit" viewBox="0 0 20 20"><path d="m4 16 .8-3.4L13.5 4a1.7 1.7 0 0 1 2.5 2.5l-8.6 8.7z"/></symbol>
    <symbol id="i-bin" viewBox="0 0 20 20"><path d="M4 5.5h12M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.7 10a1.5 1.5 0 0 0 1.5 1.5h4.6a1.5 1.5 0 0 0 1.5-1.5l.7-10"/></symbol>
    <symbol id="i-x" viewBox="0 0 20 20"><path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/></symbol>
    <symbol id="i-file" viewBox="0 0 20 20"><path d="M11.5 2.5h-5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-9z"/><path d="M11.5 2.5v4h4"/></symbol>
    <symbol id="i-image" viewBox="0 0 20 20"><rect x="3" y="4" width="14" height="12" rx="2"/><path d="m3.5 14 4-4 3 3 2-2 4 4"/><circle cx="12.8" cy="7.8" r="1"/></symbol>
    <symbol id="i-think" viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.7"/><path d="M10 6v4.2l2.7 1.8"/></symbol>
    <symbol id="i-down" viewBox="0 0 20 20"><path d="M10 4v11.5M5 11l5 5 5-5"/></symbol>
    <symbol id="i-folder" viewBox="0 0 20 20"><path d="M2.8 6.3A1.8 1.8 0 0 1 4.6 4.5h2.9l1.8 2h6.1a1.8 1.8 0 0 1 1.8 1.8v5.9a1.8 1.8 0 0 1-1.8 1.8H4.6a1.8 1.8 0 0 1-1.8-1.8z"/></symbol>
    <symbol id="i-open" viewBox="0 0 20 20"><path d="M11.5 3.5h5v5M16 4l-6.5 6.5M8.5 4.5H6A2.5 2.5 0 0 0 3.5 7v7A2.5 2.5 0 0 0 6 16.5h7a2.5 2.5 0 0 0 2.5-2.5v-2.5"/></symbol>
    <symbol id="i-save" viewBox="0 0 20 20"><path d="M10 3v9M6.5 8.8 10 12.3l3.5-3.5M3.8 13.5v1.5a2 2 0 0 0 2 2h8.4a2 2 0 0 0 2-2v-1.5"/></symbol>
  </defs>
</svg>`);
