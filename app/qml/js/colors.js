// SPDX-License-Identifier: AGPL-3.0-only
// Desktop's profile-picture-colors (src/sass/svelte-components/_theme.scss), light and dark theme shades. Used for
// avatars (components/Avatar.qml) and sender names in group chats, like Desktop's Sender.svelte.
.pragma library

var light = {
    "yellow": "#f9a800", "amber": "#ff8f00", "orange": "#ef6c00", "deep-orange": "#d84315",
    "red": "#c62828", "pink": "#ad1457", "purple": "#ac24aa", "deep-purple": "#7b3ab7",
    "indigo": "#283593", "blue": "#1565c0", "light-blue": "#0288d1", "cyan": "#0097a7",
    "teal": "#00796b", "green": "#2e7d32", "light-green": "#7cb342", "olive": "#9e9d24"
}

var dark = {
    "yellow": "#fff176", "amber": "#ffca28", "orange": "#ffa726", "deep-orange": "#ff7043",
    "red": "#ef5350", "pink": "#ec407a", "purple": "#ab47bc", "deep-purple": "#7e57d6",
    "indigo": "#6371ff", "blue": "#42a5f5", "light-blue": "#4fc3f7", "cyan": "#26c6da",
    "teal": "#26a69a", "green": "#66bb6a", "light-green": "#8bc34a", "olive": "#9e9d24"
}

// `darkTheme`: Theme.colorScheme === Theme.LightOnDark (light text on a dark ambience). `fallback` for unknown names.
function shade(name, darkTheme, fallback) {
    return (darkTheme ? dark : light)[name] || fallback
}
