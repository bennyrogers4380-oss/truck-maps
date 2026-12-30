# G9 route set: what each case is, and what to check by eye

TEST FIXTURE LIST, never shipped. OSM data (c) OpenStreetMap contributors, ODbL 1.0. OSM tags can be wrong or
out of date: **real signs win**. These cases test the app's logic against what OSM says; they do not prove the
road is how OSM says it is.

## How to run

1. Start the routing service (`routing/README.md`, `truck_route.py --serve --port 8002`; about 300 MB RAM).
2. `routing\.venv\Scripts\python tests\routes\run_routes.py` (saves every response to
   `data\local\route-runs\<date>\`, local only).
3. `ROUTE_RUN_DIR=data/local/route-runs/<date> npx vitest run --config tests/routes/vitest.config.ts`
   (check engine + the public store `data/local/store/public/restrictions-seq.v1.json`). The per-route statuses go
   to `check-report.txt` in the run folder.

`build_seq_routes.py` rebuilds `seq_routes.json` from the local SEQ extract (end points about 250 m past each end
of the target way, along connected roads). Vehicles: control car-sized (1.9 m, 1.5 t) proves the route really
uses the target; test semi 4.3 m / 42.5 t / 6 axles; rigid 3.5 m / 22.5 t (LBc only).

## Expectations

- **avoid**: no semi candidate uses the target way; if Valhalla sends one over it anyway, the check engine must
  say BLOCKED, with no Start.
- **unknown**: the target's limit can't be read (`maxheight=default`); any candidate using it is never "No known
  restriction found" and the target's segments are never PASS.
- **baseline**: a long ordinary trip; the semi's best route uses the motorway and is never BLOCKED or UNVERIFIED.
- **allow** / **allow_rigid**: the best candidate uses the road under the structure; the structure's mass limit
  never blocks the road below.

## Cases (21)

Each case in `seq_routes.json` also has a `directions_link` (openstreetmap.org car directions, for looking only).

| id | road | OSM way | limit tags | map | expect |
|---|---|---|---|---|---|
| LB-01 | Dixon Street | [way 15791914](https://www.openstreetmap.org/way/15791914) | maxheight=3, maxheight:signed=3 | [map](https://www.openstreetmap.org/?mlat=-27.61457&mlon=152.73863#map=18/-27.61457/152.73863) | avoid |
| LB-02 | Towns Street | [way 21551293](https://www.openstreetmap.org/way/21551293) | maxheight=3 | [map](https://www.openstreetmap.org/?mlat=-27.40382&mlon=152.96711#map=18/-27.40382/152.96711) | avoid |
| LB-03 | Grace Street | [way 1104891135](https://www.openstreetmap.org/way/1104891135) | maxheight=3, maxheight:signed=3 | [map](https://www.openstreetmap.org/?mlat=-27.61437&mlon=152.73860#map=18/-27.61437/152.73860) | avoid |
| LB-04 | Price Street | [way 183711143](https://www.openstreetmap.org/way/183711143) | maxheight=3.3 | [map](https://www.openstreetmap.org/?mlat=-26.62402&mlon=152.95876#map=18/-26.62402/152.95876) | avoid |
| LB-07 | Park Road | [way 39510798](https://www.openstreetmap.org/way/39510798) | maxheight=3.4 | [map](https://www.openstreetmap.org/?mlat=-27.51551&mlon=153.02022#map=18/-27.51551/153.02022) | avoid |
| MB-01 | Bells Pocket Road | [way 174299013](https://www.openstreetmap.org/way/174299013) | maxweight=3, maxweight:bus=none | [map](https://www.openstreetmap.org/?mlat=-27.28612&mlon=152.99661#map=18/-27.28612/152.99661) | avoid |
| MB-02 | Linkfield Road | [way 29342394](https://www.openstreetmap.org/way/29342394) | maxweight=4.5 | [map](https://www.openstreetmap.org/?mlat=-27.33154&mlon=153.01194#map=18/-27.33154/153.01194) | avoid |
| MB-03 | Addison Road | [way 549074967](https://www.openstreetmap.org/way/549074967) | maxweight=5, maxweight:signed=no, maxweightrating=10 | [map](https://www.openstreetmap.org/?mlat=-27.63406&mlon=152.92551#map=18/-27.63406/152.92551) | avoid |
| MB-04 | River Drive | [way 177210347](https://www.openstreetmap.org/way/177210347) | maxweight=8, maxweight:bus=none, maxweight:conditional=none @ destination | [map](https://www.openstreetmap.org/?mlat=-27.09166&mlon=152.93078#map=18/-27.09166/152.93078) | avoid |
| MB-05 | Oakey Flat Road | [way 325168309](https://www.openstreetmap.org/way/325168309) | maxweight=8, maxweight:bus=none, maxweight:conditional=none @ destination | [map](https://www.openstreetmap.org/?mlat=-27.17556&mlon=152.92226#map=18/-27.17556/152.92226) | avoid |
| MB-06 | O'Brien Road | [way 568088600](https://www.openstreetmap.org/way/568088600) | maxweight=8, maxweight:bus=none, maxweight:conditional=none @ destination | [map](https://www.openstreetmap.org/?mlat=-27.14996&mlon=152.95878#map=18/-27.14996/152.95878) | avoid |
| MB-07 | Scout Road | [way 620999055](https://www.openstreetmap.org/way/620999055) | maxweight=8, maxweight:bus=none, maxweight:conditional=none @ destination | [map](https://www.openstreetmap.org/?mlat=-27.25045&mlon=152.94043#map=18/-27.25045/152.94043) | avoid |
| MB-09 | Cedar Creek Road | [way 47062086](https://www.openstreetmap.org/way/47062086) | maxweight=15, maxweight:bus=none, maxweight:conditional=none @ destination | [map](https://www.openstreetmap.org/?mlat=-27.32892&mlon=152.80428#map=18/-27.32892/152.80428) | avoid |
| UK-02 | Pacific Highway | [way 14219549](https://www.openstreetmap.org/way/14219549) | maxheight=default | [map](https://www.openstreetmap.org/?mlat=-27.68891&mlon=153.19057#map=18/-27.68891/153.19057) | unknown |
| UK-03 | Hope Island Road | [way 14904131](https://www.openstreetmap.org/way/14904131) | maxheight=default | [map](https://www.openstreetmap.org/?mlat=-27.88092&mlon=153.33172#map=18/-27.88092/153.33172) | unknown |
| UK-06 | High Road | [way 114105303](https://www.openstreetmap.org/way/114105303) | maxheight=default | [map](https://www.openstreetmap.org/?mlat=-27.70404&mlon=153.15450#map=18/-27.70404/153.15450) | unknown |
| OU-01 | Old Cleveland Road (under Bedivere Street bridge, 28 t) | [way 575706258](https://www.openstreetmap.org/way/575706258) | maxheight=5.2 | [map](https://www.openstreetmap.org/?mlat=-27.50000&mlon=153.10270#map=18/-27.50000/153.10270) | allow |
| OU-02 | Gympie Arterial Road (under Linkfield Road bridge, 4.5 t) | [way 1072281015](https://www.openstreetmap.org/way/1072281015) | maxheight=4.8 | [map](https://www.openstreetmap.org/?mlat=-27.33139&mlon=153.01163#map=18/-27.33139/153.01163) | allow |
| OU-03 | Warrego Highway (under Mount Crosby Road bridge, 30 t) | [way 570990374](https://www.openstreetmap.org/way/570990374) | maxheight=5.9 | [map](https://www.openstreetmap.org/?mlat=-27.57398&mlon=152.79197#map=18/-27.57398/152.79197) | allow |
| LBc-01 | Old Cleveland Road | [way 1210018368](https://www.openstreetmap.org/way/1210018368) | maxheight=5.3 | [map](https://www.openstreetmap.org/?mlat=-27.50001&mlon=153.10242#map=18/-27.50001/153.10242) | allow_rigid |
| BASE-01 | M1 Pacific Motorway, Eight Mile Plains to Nerang (58 km) | [way 157488485](https://www.openstreetmap.org/way/157488485) | none | [directions](https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=-27.57330%2C153.08650%3B-27.99350%2C153.33600) | baseline |

Dropped (the control's best route didn't use the target with automatic end points; rework by hand): LB-05 Park
Road Milton, LB-06 Nambour, MB-08 Dornoch Terrace, UK-01 Musgrave Road, UK-04 Allison Street, UK-05 Loganlea
Road, OU-04 Wickham Terrace.

## By eye (for a person, once per case, not per build)

Open the map link. Check: the target way is where the limit sign is (street-level imagery if there is any), the
limit matches the sign, and for OU the road really passes under the bridge (not beside it). Write the date and
what you saw next to the case here. Not done yet.

## Run 2026-12-30 (main 06cf090, tiles from the Geofabrik QLD clip, store generated 2026-12-30T11:52Z)

46/46 tests pass. Valhalla-level: LB 5/5 avoid, MB 3/8 avoid (MB-03: no route at all), UK 3/3, OU 3/3, LBc 1/1
and BASE 1/1 as expected. BASE-01: UNKNOWN_ITEMS (some items on the trip have no limit data), the M1 way itself PASS.

- **MB-04, 05, 06, 07, 09: Valhalla sends the 42.5 t semi over 8 t and 15 t bridges** tagged
  `maxweight:conditional=none @ destination` when the trip ends about 300 m past the bridge. The check engine
  says BLOCKED on every one (the 8 t limit applies; the exemption can't be checked). Safe, but the driver gets
  only a blocked route. Bridges without the conditional tag (MB-01..03) are avoided.
- MB-01: the semi avoids the bridge but its route is BLOCKED because the end point snaps onto the 3 t approach
  way 174299015 (the destination itself is on a restricted road).
- LB-04 route 0 (3.9 km): UNVERIFIED, because no way on the route has any store row ("no restriction data found
  anywhere on this route"). Fails safe, but short trips in areas with no data will often show Unverified.
- OU-01..03: the road under each mass-limited bridge is PASS for the semi; the bridge's limit is not applied below.
