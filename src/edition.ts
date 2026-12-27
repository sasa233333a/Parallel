// Only the isolated Apple build uses this mode. Web and desktop keep their defaults.
export const iosPilot = import.meta.env?.MODE === 'ios-pilot'
export const brandIcon = iosPilot ? './favicon.svg' : '/favicon.svg'
