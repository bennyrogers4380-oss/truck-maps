# SEQ route-set CANDIDATES (not yet verified)

TEST FIXTURE SOURCE LIST, not production data. From OpenStreetMap (ODbL-1.0) via the Overpass API, bbox -28.3,152.4,-26.3,153.6, OSM base timestamp 2026-12-30T10:44:51Z, pulled 2026-12-30 by QA and Safety Manager. A candidate is promoted to `seq_routes.json` only after (a) a second look at the way's geometry and layer in the SEQ extract and (b) a Valhalla route through/under it with the expected result written down. **Nothing here is ground truth: OSM tags can be wrong or out of date; real signs win.**

Counts in the pull: 2124 ways with maxheight/maxweight/maxaxleload; 331 `maxheight=default`, 12 `maxweight=inf` (both must parse to UNKNOWN).


## LB low clearance <= 4.3 m (truck at 4.3 m must avoid or be BLOCKED; LBc: 3.5 m rigid may pass)

| way | name | highway | structure | limit tags | centre lat,lon | note |
|---|---|---|---|---|---|---|
| [15791914](https://www.openstreetmap.org/way/15791914) v7 (2025-04-07) | Dixon Street | secondary | road layer=- | maxheight=3 | -27.61452,152.73863 |  |
| [21551293](https://www.openstreetmap.org/way/21551293) v8 (2020-01-14) | Towns Street | tertiary | road layer=- | maxheight=3 | -27.40402,152.96705 |  |
| [1104891135](https://www.openstreetmap.org/way/1104891135) v2 (2025-04-07) | Grace Street | secondary | road layer=- | maxheight=3 | -27.61436,152.73853 |  |
| [1104891136](https://www.openstreetmap.org/way/1104891136) v3 (2025-07-03) | Dixon Street | secondary | road layer=- | maxheight=3 | -27.61464,152.73855 |  |
| [183711143](https://www.openstreetmap.org/way/183711143) v11 (2026-02-26) | Price Street | tertiary | road layer=- | maxheight=3.3 | -26.62421,152.95899 |  |
| [981132351](https://www.openstreetmap.org/way/981132351) v4 (2024-04-29) | Park Road | tertiary | road layer=- | maxheight=3.3 | -27.46969,153.00412 |  |
| [1047516349](https://www.openstreetmap.org/way/1047516349) v3 (2023-10-27) | Park Road | tertiary | road layer=- | maxheight=3.3 | -27.46934,153.00388 |  |
| [1047516353](https://www.openstreetmap.org/way/1047516353) v4 (2024-01-14) | Park Road | tertiary | road layer=- | maxheight=3.3 | -27.46931,153.00395 |  |
| [1094411235](https://www.openstreetmap.org/way/1094411235) v1 (2022-09-14) | (unnamed) | primary | road layer=- | maxheight=3.3 | -26.62450,152.95948 |  |
| [39510798](https://www.openstreetmap.org/way/39510798) v14 (2025-05-13) | Park Road | tertiary | road layer=- | maxheight=3.4 | -27.51530,153.02026 |  |

## MB load-limited bridge < 42.5 t (semi 42.5 t avoid/BLOCKED; MBc: lighter rigid allowed if under limit)

| way | name | highway | structure | limit tags | centre lat,lon | note |
|---|---|---|---|---|---|---|
| [195543905](https://www.openstreetmap.org/way/195543905) v1 (2012-12-10) | Neilson Road | unclassified | bridge layer=1 | maxweight=2 | -26.40269,152.63151 |  |
| [174299013](https://www.openstreetmap.org/way/174299013) v10 (2025-04-04) | Bells Pocket Road | secondary | bridge layer=1 | maxweight=3 | -27.28642,152.99645 |  |
| [29342394](https://www.openstreetmap.org/way/29342394) v18 (2024-09-20) | Linkfield Road | primary | bridge layer=1 | maxweight=4.5 | -27.33150,153.01168 |  |
| [549074967](https://www.openstreetmap.org/way/549074967) v7 (2022-12-11) | Addison Road | tertiary | bridge layer=1 | maxweight=5 | -27.63404,152.92539 |  |
| [177210347](https://www.openstreetmap.org/way/177210347) v7 (2026-04-19) | River Drive | secondary | bridge layer=1 | maxweight=8 | -27.09188,152.93117 |  |
| [325168309](https://www.openstreetmap.org/way/325168309) v7 (2024-01-01) | Oakey Flat Road | secondary | bridge layer=1 | maxweight=8 | -27.17540,152.92207 |  |
| [568088600](https://www.openstreetmap.org/way/568088600) v9 (2025-04-25) | O'Brien Road | tertiary | bridge layer=1 | maxweight=8 | -27.15009,152.95877 |  |
| [620999055](https://www.openstreetmap.org/way/620999055) v11 (2024-11-21) | Scout Road | tertiary | bridge layer=1 | maxweight=8 | -27.25055,152.94041 |  |
| [10037618](https://www.openstreetmap.org/way/10037618) v16 (2025-08-04) | Dornoch Terrace | tertiary | bridge layer=1 | maxweight=14.5 | -27.48687,153.01095 |  |
| [47062086](https://www.openstreetmap.org/way/47062086) v10 (2024-01-01) | Cedar Creek Road | tertiary | bridge layer=1 | maxweight=15 | -27.32898,152.80434 |  |

## UK/parse non-numeric limit tags (default / inf / none): must be UNKNOWN, never unlimited

| way | name | highway | structure | limit tags | centre lat,lon | note |
|---|---|---|---|---|---|---|
| [6869400](https://www.openstreetmap.org/way/6869400) v27 (2025-08-18) | Musgrave Road | tertiary | road layer=- | maxheight=default | -27.49835,152.97216 |  |
| [8063543](https://www.openstreetmap.org/way/8063543) v14 (2024-02-29) | (unnamed) | secondary | road layer=- | maxheight=default | -27.40012,153.07876 |  |
| [14219549](https://www.openstreetmap.org/way/14219549) v13 (2026-08-29) | Pacific Highway | tertiary | road layer=- | maxheight=default | -27.68899,153.19059 |  |
| [14904131](https://www.openstreetmap.org/way/14904131) v21 (2024-02-18) | Hope Island Road | primary | road layer=- | maxheight=default | -27.88096,153.33162 |  |
| [43882393](https://www.openstreetmap.org/way/43882393) v24 (2026-05-04) | (unnamed) | secondary | road layer=- | maxheight=default | -27.39589,153.10597 |  |
| [61884796](https://www.openstreetmap.org/way/61884796) v13 (2025-10-15) | Allison Street | tertiary | road layer=- | maxheight=default | -27.43975,153.04034 |  |
| [95626006](https://www.openstreetmap.org/way/95626006) v7 (2026-02-17) | Loganlea Road | tertiary | road layer=- | maxheight=default | -27.67081,153.13899 |  |
| [114105303](https://www.openstreetmap.org/way/114105303) v19 (2026-02-20) | High Road | tertiary | road layer=- | maxheight=default | -27.70451,153.15438 |  |

## OU over/under candidates: a mass-limited bridge within 60 m of a height-limited road (check they really cross)

| way | name | highway | structure | limit tags | centre lat,lon | note |
|---|---|---|---|---|---|---|
| [17160149](https://www.openstreetmap.org/way/17160149) v14 (2024-04-28) | Bedivere Street | tertiary | bridge layer=1 | maxweight=28 t | -27.50023,153.10249 | deck (mass) |
| [575706258](https://www.openstreetmap.org/way/575706258) v8 (2024-08-07) | Old Cleveland Road | trunk | road layer=- | maxheight=5.2 | -27.49996,153.10271 | under? near way 17160149 |
| [17160149](https://www.openstreetmap.org/way/17160149) v14 (2024-04-28) | Bedivere Street | tertiary | bridge layer=1 | maxweight=28 t | -27.50023,153.10249 | deck (mass) |
| [1210018368](https://www.openstreetmap.org/way/1210018368) v3 (2024-08-07) | Old Cleveland Road | trunk | road layer=- | maxheight=5.3 | -27.50003,153.10247 | under? near way 17160149 |
| [29342394](https://www.openstreetmap.org/way/29342394) v18 (2024-09-20) | Linkfield Road | primary | bridge layer=1 | maxweight=4.5 | -27.33150,153.01168 | deck (mass) |
| [1072281015](https://www.openstreetmap.org/way/1072281015) v4 (2025-01-18) | Gympie Arterial Road | motorway | road layer=- | maxheight=4.8 | -27.33149,153.01160 | under? near way 29342394 |
| [29342394](https://www.openstreetmap.org/way/29342394) v18 (2024-09-20) | Linkfield Road | primary | bridge layer=1 | maxweight=4.5 | -27.33150,153.01168 | deck (mass) |
| [1072281016](https://www.openstreetmap.org/way/1072281016) v4 (2025-01-18) | Gympie Arterial Road | motorway | road layer=- | maxheight=4.7 | -27.33153,153.01177 | under? near way 29342394 |
| [35543168](https://www.openstreetmap.org/way/35543168) v16 (2025-06-13) | Mount Crosby Road | primary | bridge layer=1 | maxweight=30 | -27.57458,152.78979 | deck (mass) |
| [570990374](https://www.openstreetmap.org/way/570990374) v5 (2023-09-21) | Warrego Highway | motorway | road layer=- | maxheight=5.9 | -27.57441,152.79025 | under? near way 35543168 |
| [214322321](https://www.openstreetmap.org/way/214322321) v12 (2025-07-17) | Turbot Street | primary | bridge layer=2 | maxweight=22 | -27.46501,153.02634 | deck (mass) |
| [280421138](https://www.openstreetmap.org/way/280421138) v10 (2025-07-18) | Wickham Terrace | tertiary | covered layer=-1 | maxheight=4.6 | -27.46480,153.02681 | under? near way 214322321 |

## Still needed
- CL closures: no real feed yet; synthetic fixtures until the Data team picks a closures source (QLDTraffic?).
- NW approved networks: needs the NHVR network layer (local only, never in git) from the Data team.
- SPV: needs the TMR SPV bridge layer from the Data team.
- BASE: long motorway runs; set once Valhalla tiles exist.
- DIR: search for maxheight:forward/backward when the full extract is local.

