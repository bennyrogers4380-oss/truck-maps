# Competitors: truck navigation used in Australia

Researched 2026-12-30. I could not read Reddit, and the AU forums I tried were blocked, so the "likes and complaints"
below come mostly from app stores, Trustpilot and old Whirlpool snippets that turned up in searches. Prices are
indicative only: they change and some are undated.

| Product | Price (indicative) | AU coverage | Liked | Common complaints |
|---|---|---|---|---|
| **Garmin dezl LGV620 / LGV820** (dash unit) | LGV620 $599 RRP ($499 on sale); LGV820 $1,199 ($899 on sale) at JB Hi-Fi | AU/NZ maps preloaded (LGV range). The US "OTR" models sold in AU are imports with unclear AU maps | Purpose-built unit, large screen | Expensive. I found only US reviews, mixed. [JB Hi-Fi](https://www.jbhifi.com.au/products/garmin-dezl-lgv620-mt-s-gps-truck-navigation), [Good Guys](https://www.thegoodguys.com.au/garmin-dezl-lgv620-mt-s-gps-truck-navigation-010-02923-20) |
| **Navman MyTruck II/III** (dash unit) | $499 at launch (old figure) | AU | AU support staff praised once | Hardware faults, worn mounts, weak reviews. [ProductReview](https://www.productreview.com.au/listings/navman-my-truck), [OwnerDriver](https://www.ownerdriver.com.au/product-news/1611/navman-launches-mytruck-iii-gps) |
| **TomTom GO Expert** (app/unit) | Subscription; AUD price not shown | AU (en_au site), offline maps updated weekly | The most recommended in forums (mostly UK) | One AU user said it sent them onto unsuitable roads; a US RV forum says the app ignored a low bridge. [TomTom AU](https://www.tomtom.com/en_au/navigation/mobile-apps/go-expert-app/), [iRV2](https://www.irv2.com/threads/sygic-truck-rv-and-tomtom-go-expert-were-both-big-failures-for-me.2208766/) |
| **Sygic Truck & RV** (app) | About A$99.99 for the AU Truck pack or A$15.49 a month (third-party listing, undated) | AU & NZ | 4.4 stars from 1.8K ratings on the AU App Store; cheap backup | CarPlay failures, support stopped replying, licence lost on a new phone, turn prompts too late; Trustpilot users say it routed them toward a bridge too low for their vehicle. [AU App Store](https://apps.apple.com/au/app/sygic-truck-rv-navigation/id992127700), [Trustpilot](https://uk.trustpilot.com/review/www.sygic.com?page=2) |
| **CoPilot Truck** (Trimble) | Truck add-on 9.99 a month / 119.99 a year (US store; AU price not confirmed) | Truck support in AU **not confirmed** | Fleet use | Few reviews found. [App Store](https://apps.apple.com/app/id504677517) |
| **NaviTruck** (app) | Not checked | Lists Australia/Oceania | A vendor guide claims it warns about low bridges with no route set | Only vendor and single-review evidence. [NaviTruck AU guide (vendor)](https://www.navitruck.pro/best-truck-caravan-gps-app-australia) |
| **NHVR Route Planner / National Network Map** | Free | National (not Tasmania) | Official HV networks, height and rest area layers | Planning and permit tool, not turn-by-turn; phase 1 covers only Class 2, single route. [NHVR](https://www.nhvr.gov.au/road-access/route-planner/national-network-map/phase-1-faqs) |
| **Truckwiz / RestSpace / Rest Area Near Me** | Free or low cost | AU / QLD | Truck stops and rest areas (RestSpace: about 2,000 QLD stops with check-in to show which are taken) | Niche; RestSpace may be dated (launched 2018). [RestSpace](https://apps.apple.com/au/app/restspace/id1266607495), [Qld statement](https://statements.qld.gov.au/statements/84390) |
| **Google Maps / Waze / Apple Maps** | Free | Full | Best traffic and search, familiar | No truck mode in AU. Google's truck routing is a US-only developer API. [FreightWaves](https://www.freightwaves.com/news/google-maps-just-launched-truck-aware-routing-that-knows-about-low-bridges-and-weight-limits-here-is-what-it-means-and-what-it-does-not) |
| **Hammer, Trucker Path** | Free + subscription | **US/Canada/Mexico only**; not usable in AU | n/a | n/a. [Hammer listing](https://apps.apple.com/app/id1478863996), [Trucker Path](https://apps.apple.com/us/app/trucker-path-truck-gps-map/id782746890) |

Across the forums, the common advice is that no truck GPS is trustworthy on its own: check bridge heights and load
limits against other sources (Whirlpool and TransportForum snippets in search results, mostly old or UK).

## Where a free SEQ prototype could do better
1. **Trustworthy local height data.** Use QR, TMR and BCC clearance data at the known hotspots (Rocklea, Wulkuraka,
   Indooroopilly, Wynnum and the others), show where each figure came from and when it was retrieved, and never
   silently omit a restriction. The big apps rely on global map vendors, and users report low-bridge misses.
2. **Free with no subscription and no licence lock-in.** Sygic's lost licences and TomTom/CoPilot subscriptions are
   real pain points; a web app has no install or licence to lose.
3. **A safety check that does not need a route set.** Warn about any low or load-limited structure ahead even when the
   driver is just driving. Only NaviTruck claims this, and only in its own guide.
4. **QLD rules built in.** Combine NHVR/TMR network access with QLDTraffic closures in one view. Today drivers juggle
   the NHVR map, QLDTraffic and a nav app.
5. **Night and cab-mount design.** Large prompts that come early enough (Sygic users complain that prompts come only
   seconds before the turn).
Our limits: no CarPlay or Android Auto, no offline maps at first, and SEQ only. We must say these plainly.
