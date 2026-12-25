# Asset licence manifest

Nothing was purchased. Every third-party item below allows commercial use.

| Asset | Used for | Source | Licence |
|---|---|---|---|
| Godot Engine 4.6.3 | Engine and Windows runtime | github.com/godotengine/godot, official release | MIT (`licenses/GODOT_LICENSE.txt`, `GODOT_THIRD_PARTY_COPYRIGHT.txt`) |
| MakeHuman base mesh, default rig, skin weights, 7 body-shape targets | Anatomy and skeleton of the White Lady, the two survivors, the shadows, and the first-person arm | github.com/makehumancommunity/makehuman, `makehuman/data` | CC0 1.0 (assets section of `licenses/MakeHuman_asset_licence_CC0.md`). No AGPL source code from that project is used. |
| Ground037, Rock023 | Ground, landslide rock, stepping stones | ambientCG, obtained through the Terrain3D demo project | CC0 1.0 (`licenses/ambientCG_CC0_notice.txt`) |
| Leaf-litter and grass ground scans | Forest floor. The grass set ships but is not currently placed. | cc0textures.com (now ambientCG), obtained through the HTerrain demo project | CC0 1.0 per that project's README (`licenses/cc0textures_source_note.md`). That README names the site but not each texture ID. |
| Spectral, Barlow Condensed, Anton, Bungee, Courier Prime, Nothing You Could Do | Interface, signage, notes | github.com/google/fonts | SIL OFL 1.1 (`licenses/OFL_*.txt`) |

## Made for this project

Everything else is original and generated from source in this repository:

- All other textures and all signage: `tools_src/tex_surfaces.py`, `tex_foliage.py`, `tex_signs.py`
- The dress (cloth simulation), hair and final White Lady mesh: `tools_src/lady.py`
- All 272 sounds, whispers and music: `tools_src/audio.py` (88) and `audio2.py` (184). Synthesised, no recordings, no cloned voices.
- Survivor clothing, hair and first-person arm: `tools_src/survivors.py`
- 37 carried items, 13 furniture props and the mannequin: `scripts/tools/item_models.gd` and `prop_models.gd`
- All architecture, vehicles, plants and props: `scripts/tools/kit.gd`, `props.gd`, `houses.gd`, `build_world.gd`

Brands, places, people and phone messages in the game are invented. "Luz Magsalin", "Kapitan Ernesto Valdez", "Padre Abel", "Isko", "Nena" and "Barangay Santa Lucia" are fictional.

## Before a commercial release

- Keep `licenses/` with every copy of the game. MIT and OFL require their notices to travel with it.
- The in-game Credits screen already names these sources.
- Have a Filipino editor review the dialogue and notes. They were written by an AI.
