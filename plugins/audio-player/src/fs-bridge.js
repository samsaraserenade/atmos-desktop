// Audio Player's own main-process handlers (main.cjs): folder dialogs,
// directory walks, tag fallbacks, "show in folder".
import atmos from 'atmos-sdk';

const invoke = (name, ...args) => atmos.invoke('plugin:audio-player', name, ...args);

export const audioFs = {
  /** The native folder dialog; the folder you pick becomes readable (main.cjs). */
  chooseFolder: () => invoke('choose-folder'),
  /** Tell the main process which picked folders the library still uses; it forgets the rest. */
  keepFolders: folders => invoke('keep-folders', folders),
  /** Once per install: hand over the folders an existing library already had. */
  adoptFolders: folders => invoke('adopt-folders', folders),
  chooseCover: mediaPath => invoke('choose-cover', mediaPath),
  /** "Open file": the native file dialog; the files you pick become readable, as paths (main.cjs). */
  chooseFiles: () => invoke('choose-files'),
  directoryExists: folderPath => invoke('directory-exists', folderPath),
  listDirTree: (folderPath, extensions) => invoke('list-dir-tree', folderPath, extensions),
  listFiles: (folderPath, extensions) => invoke('list-files', folderPath, extensions),
  readCoverSidecar: filePath => invoke('read-cover-sidecar', filePath),
  /** Songs' tags, up to 512 at once, read and kept in the main process: [{ tags, hasPicture } | { error }]. */
  readTags: filePaths => invoke('read-tags', filePaths),
  /** An album's picture from one of its songs (its own, else a cover image beside it): { data, format } | null. */
  readCover: filePath => invoke('read-cover', filePath),
  readTagFallback: filePath => invoke('read-tag-fallback', filePath),
  showItem: filePath => invoke('show-item', filePath),
  /** Songs opened in Atmos Files: their tags, read through what Atmos handed over: [{ tags } | { error }]. */
  openedTags: filePaths => invoke('opened-tags', filePaths),
  /** A song opened in Atmos Files: its picture, else the album cover handed with it: { data, format } | null. */
  openedCover: (filePath, coverPath) => invoke('opened-cover', filePath, coverPath),
  /** The files opened in Atmos Files still queued: main.cjs lets go of the rest (opened-keep). */
  keepOpened: paths => invoke('opened-keep', paths),
  /** A file on disk as the URL Audio Player's resource provider serves it at. */
  mediaUrl(filePath) {
    const segments = String(filePath).replace(/\\/g, '/').split('/').map(encodeURIComponent);
    return `atmos-resource://audio-player-media/${segments.join('/')}`;
  },
};
