/** What a person is told about a kind of file. */
export interface FileType {
  label: string;
  /** null for common types that need no extra warning. */
  warning: string | null;
}

const groups: (FileType & { extensions: string })[] = [
  { label: "Photo", warning: null, extensions: "jpg jpeg png gif webp heic heif avif bmp tif tiff dng" },
  { label: "Video", warning: null, extensions: "mp4 mov m4v mkv webm avi mpg mpeg 3gp" },
  { label: "Audio", warning: null, extensions: "mp3 m4a aac wav flac ogg oga opus aif aiff" },
  { label: "PDF document", warning: null, extensions: "pdf" },
  { label: "Text", warning: null, extensions: "txt md csv" },
  { label: "Document", warning: null, extensions: "docx xlsx pptx rtf pages numbers key" },
  {
    label: "Program",
    warning: "This is a program. It can take over your device when opened. Accept it only if you asked for it.",
    extensions:
      "exe com scr msi msp mst msix msixbundle appx appxbundle appinstaller pif cpl dll sys ocx gadget jar jnlp apk apks aab xapk ipa app pkg mpkg deb rpm run bin appimage flatpak flatpakref snap elf xpi crx",
  },
  {
    label: "Script",
    warning: "This is a script. It can take over your device when opened. Accept it only if you asked for it.",
    extensions:
      "bat cmd js jse mjs cjs vb vbs vbe ws wsf wsh wsc ps1 ps1xml ps2 psc1 psd1 psm1 hta sct sh bash zsh csh ksh fish command tool scpt scptd applescript workflow action py pyc pyw pyz rb pl php lua tcl ahk au3 reg inf",
  },
  {
    label: "Web page",
    warning: "This is a web page. It can run code or show a fake login when opened.",
    extensions: "html htm xhtml xht shtml mht mhtml svg svgz xml xsl xslt swf",
  },
  {
    label: "Document that can hold macros",
    warning: "This type can contain small programs, called macros. Never turn on macros or editing if it asks you to.",
    extensions:
      "doc dot docm dotm xls xlt xla xlsm xltm xlam xlsb xll ppt pps pot pptm potm ppam ppsm sldm mdb accdb accde pub one onepkg odt ods odp",
  },
  {
    label: "Archive",
    warning: "This file has other files inside, which we cannot see. Check them before you open anything.",
    extensions: "zip zipx rar 7z tar gz tgz bz2 tbz tbz2 xz txz zst lz lzma cab arj ace lzh z",
  },
  {
    label: "Disk image",
    warning: "This file acts like a disk and can hold programs. Accept it only if you asked for it.",
    extensions: "iso img dmg vhd vhdx vmdk toast udf",
  },
  {
    label: "Shortcut or settings file",
    warning: "This file can start programs or change settings when opened. Accept it only if you asked for it.",
    extensions:
      "lnk url webloc website desktop scf library-ms search-ms searchconnector-ms settingcontent-ms theme themepack msc chm hlp job rdp diagcab mobileconfig",
  },
];

const types = new Map<string, FileType>(
  groups.flatMap(({ label, warning, extensions }) =>
    extensions.split(" ").map((extension): [string, FileType] => [extension, { label, warning }]),
  ),
);

const unknown: FileType = {
  label: "Unknown type",
  warning: "We do not recognise this type of file. Accept it only if you know what it is.",
};

/** Describes a file by its real extension; anything not on the list gets a warning. */
export function fileType(extension: string): FileType {
  return types.get(extension) ?? unknown;
}
