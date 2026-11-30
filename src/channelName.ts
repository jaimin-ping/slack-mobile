/** Channel names are lower case letters, digits, "-" and "_": spaces become "-" and anything else is dropped. */
export const formatChannelName = (text: string): string => text.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '');

/** The longest a channel name may be. */
export const CHANNEL_NAME_MAX = 60;
