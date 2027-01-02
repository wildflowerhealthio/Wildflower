# App icons

One icon for each Wildflower app, as one family with the logo: plants drawn
like an old botanical plate, each shaped to suggest what its app does.

![Every icon at 128 and 48 px, in colour and greyscale, on light and on dark](./contact-sheet.png)

| Icon               | App                       | Plant                      | Suggests                              |
| ------------------ | ------------------------- | -------------------------- | ------------------------------------- |
| `medications`      | Wildflower Medications    | Barrel cactus in flower    | A pill bottle with a white cap        |
| `plots`            | Wildflower Plots          | Cattails                   | A bar chart                           |
| `assistant`        | Wildflower Assistant      | Lily pad, three flowers    | A speech bubble with three dots       |
| `derivation`       | Wildflower Derivation     | Mangrove                   | Many sources joining into one value   |
| `fhir-sync-pebble` | FHIR Sync for Pebble      | Square bloom, strap leaves | A Pebble watch and its four buttons   |
| `strength`         | Wildflower Strength       | Slices of log              | A dumbbell                            |
| `importer`         | Wildflower Importer       | Pitcher plant              | Things from several places, going in  |
| `synthetic-data`   | Synthetic Data Loader     | Plastic office plant       | Realistic, but not real               |
| `ohif-viewer`      | Wildflower Imaging (OHIF) | Leaf skeleton              | An X-ray                              |
| `app-catalog`      | App Catalog               | Seed tray                  | A grid of apps, with a plus           |
| `server-docs`      | Server Docs               | Stem of coloured leaves    | A list of endpoints, tagged by method |

## Files

- `originals/`: 1024 x 1024 PNGs, committed. Every other size is scaled from these.
- `drawings/`: one short file per icon.
- `icongen/plate.py`: the renderer. `icongen/botany.py`: leaves, stems, flowers and colours.
- `render.py`: draws the originals and scales them.
- `contact-sheet.png`: every icon at 128 and 48 px, on light and dark.
- `sized/`: generated, not committed.

## Drawing

```sh
pip install -r requirements.txt
python3 render.py                      # everything, about a minute
python3 render.py plots --sheet        # one icon, and the contact sheet
```

Copy a size to the site that ships it, from the repo root:

```sh
python3 slices/branding/icons/render.py --sizes --copy 256 \
  apps/app-catalog/app-catalog-web/public/images/icons
```

`SIZES` in `render.py` lists the sizes and what each is for. A
drawing always comes out the same: its randomness is seeded. Another version of
OpenCV may move a few pixels.

## Adding or changing an icon

1. Copy the closest file in `drawings/`. `draw(size)` builds a `Plate` and
   returns an image. Coordinates are 0 to 1024, from the top left.
2. Build a mask (`blob`, `ellipse`, `tube`), choose a tone (`puff` for rounded
   things, `round_tone(across(m))` for upright ones), and paint it with
   `p.shape(...)`. Later shapes cover earlier ones.
3. Add the name to `ICONS`, and a row above.
4. Run with `--sheet`, and judge the 48 px row before the large one.
5. Copy the new size to each site that ships it.

What has held the family together:

- **48 px decides.** Few, large parts. Detail that vanishes at 48 px is texture, not meaning.
- **A plant first, an object second.** A literal object with leaves stuck on looks wrong. So does a plant nobody can read.
- **Outline and tone tell icons apart**, not colour alone. Check the greyscale row.
- **Flat cream fills the square** (`#FDF4E3`, from the logo): no transparency, border or rounded corners. The page adds its own.
- **No letters or numbers.**
- **Only `synthetic-data` is smooth.** Its missing ink texture is the joke.
- `fhir-sync-pebble` runs off the top and bottom on purpose. Every other icon keeps a margin.

See [SOURCES.md](./SOURCES.md) for where the artwork comes from.
