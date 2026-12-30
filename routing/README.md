# Routing (M1): Valhalla truck candidates for SEQ

Valhalla runs natively on Windows from the `pyvalhalla` 3.9.3 wheel (no Docker, no WSL). It only supplies
**candidate** routes; it is not a safety check. Every candidate must be checked against the restriction store
(packages/check) before anything is shown as anything other than UNVERIFIED. Edge format: [EDGES.md](EDGES.md).

| File | What it does |
|---|---|
| `make_config.py` | writes `valhalla.json` (pyvalhalla defaults + our overrides: 2 threads, 256 MB cache, no bicycle, paths into `data/local/valhalla/`) |
| `valhalla.json` | the config (paths relative to `routing/`) |
| `clip_seq.py` | fallback SEQ routing extract from the Geofabrik Queensland extract (use only if the pipeline's `data/local/osm/seq-latest.osm.pbf` isn't there) |
| `build_tiles.py` | builds admin polygons, routing tiles and the way-layer file |
| `way_layers.py` | OSM `layer` tag per way id (Valhalla drops that tag) |
| `truck_route.py` | CLI and local HTTP service: vehicle profile + two points -> candidate routes with edge detail |

Nothing built here is committed: extracts, tiles and the layer file live in `data/local/` (gitignored).

## Set up (once)

```powershell
cd truck-maps\routing
py -3.14 -m venv .venv          # any Python >= 3.12 (the wheel is cp312-abi3)
.venv\Scripts\python -m pip install -r requirements.txt
```

## Build the SEQ tiles

1. Get the extract. Preferred: the Data and Research pipeline's `data\local\osm\seq-latest.osm.pbf`.
   Fallback (what M1 was built with):
   ```powershell
   # Geofabrik Queensland (~210 MB, ODbL), checked against its .md5
   curl.exe -L -o ..\data\local\osm\source\queensland-latest.osm.pbf https://download.geofabrik.de/australia-oceania/australia/queensland-latest.osm.pbf
   .venv\Scripts\python clip_seq.py          # -> data\local\osm\seq-routing.osm.pbf (~34 MB, ~7 min)
   ```
   The clip keeps highway ways touching the SEQ box `151.80,-28.40,153.65,-26.00` (Toowoomba/Warwick to the
   coast, Gympie to the NSW border), their nodes (with tags) and turn restrictions.
2. Build (about 4 min on the laptop, 2 threads; it completed with about 2 GB of RAM free; tiles ~170 MB):
   ```powershell
   .venv\Scripts\python build_tiles.py                     # uses data\local\osm\seq-latest.osm.pbf
   # or, with the fallback clip; admin polygons from the full Queensland file:
   .venv\Scripts\python build_tiles.py --pbf ..\data\local\osm\seq-routing.osm.pbf --admin-pbf ..\data\local\osm\source\queensland-latest.osm.pbf
   ```
   It refuses extracts over 400 MB (SEQ only). Output: `data\local\valhalla\{tiles\, admin.sqlite,
   way_layers.json, BUILD_INFO.txt}`. `BUILD_INFO.txt` records the extract and its OSM timestamp; it is copied
   into every response (`engine.tiles`).

## Run

CLI (prints JSON, or writes it with `--out`):
```powershell
.venv\Scripts\python truck_route.py --from=-27.4897,153.0355 --to=-27.4436,153.0386 `
  --height 4.3 --width 2.5 --length 19 --gross-mass 42.5 --axle-load 9 --axle-count 6 --alternates 2
```
Use `--from=` / `--to=` with the equals sign (southern latitudes start with `-`). Add `--hazmat` for
dangerous goods.

Local HTTP service (binds 127.0.0.1 only, one request at a time, CORS open for the local web app):
```powershell
.venv\Scripts\python truck_route.py --serve --port 8002
curl.exe http://127.0.0.1:8002/health
curl.exe -X POST http://127.0.0.1:8002/route -H "Content-Type: application/json" -d "{\"from\":[-27.4897,153.0355],\"to\":[-27.4436,153.0386],\"alternates\":2,\"vehicle\":{\"height_m\":4.3,\"width_m\":2.5,\"length_m\":19,\"gross_mass_t\":42.5,\"axle_load_t\":9,\"axle_count\":6,\"hazmat\":false}}"
```
The service holds the tiles in memory (a few hundred MB); stop it (Ctrl+C) when you're done.

A route takes well under a second once the service is up; the CLI pays ~1-2 s start-up each run.

## Known limits (M1)

- **Valhalla is not the check.** Its truck costing reads OSM `maxheight`, `maxweight`, `maxaxleload`, `hgv`,
  `hazmat` and treats a missing tag as no limit. The check engine must apply the restriction store per
  `way_id` and treat missing data as UNKNOWN.
- **`layer` comes from a sidecar file**, joined by way id; Valhalla 3.9.3 has no layer attribute.
- **No country polygon.** The Queensland extract doesn't contain a complete Australia boundary, so the admin
  db holds Queensland only. Left-hand driving is correct (`drive_on_right: false`), but Valhalla's Australia
  country access overrides are not applied. Fix later: build admins from the Australia extract.
- No time zone db, so no time-dependent routing (not needed yet).
- `edge_id` changes on every tile rebuild; use `way_id` + `direction` + shape range as the stable reference.
- Under-bridge relationships (which road passes beneath which bridge) are not in Valhalla's output; they need
  the restriction store (SPEC routing logic item 4, waiting on the rest of the brief).

Test output kept in the repo is a labelled fixture: `fixtures/routing/` (real output on real OSM data;
never for production builds).
