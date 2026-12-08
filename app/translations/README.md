# Translations

- `harbour-trident-de.ts`: German.
- `harbour-trident-gsw.ts`: Swiss German. Where it has no text, the app shows the German one. Its strings come from
  [Threema Android](https://github.com/threema-ch/threema-android)'s `values-gsw` (AGPL-3.0, like Trident) where
  Threema has the same text, and from native speakers for the rest. It says `language="de_CH"` because Qt 5.6 has no
  plural rules for `gsw`; Swiss German's are German's.

The app follows the phone's language unless one is chosen in Settings (`app/src/language.cpp`; applies at the next
start). English is the source text.

After changing strings in the app, run `scripts/update-translations.sh` (the SDK's `lupdate`) and translate the new
entries; CI fails if the `.ts` files are not up to date.
