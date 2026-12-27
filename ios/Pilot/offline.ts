// The Apple pilot has no update feed or server selection.
export function pageVersion() { return '' }
export function desktop() { return { info: { localOnly: true } } }
export function useDesktopUpdates() { return undefined }
