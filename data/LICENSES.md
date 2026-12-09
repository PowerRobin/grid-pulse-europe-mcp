# Data sources & licenses

| File | Source | License |
| --- | --- | --- |
| `zones-europe.json` (single-zone countries) | [Natural Earth](https://www.naturalearthdata.com) 1:50m admin-0 countries | Public domain |
| `zones-europe.json` (NO-1..5, SE-1..4, IT-*, DK-1/2) | [geoBoundaries](https://www.geoboundaries.org) gbOpen ADM1/ADM2, merged into bidding zones. These borders follow administrative regions and are therefore **approximate**. | CC BY 4.0 |

Country flags in the widgets come from [flag-icons](https://github.com/lipis/flag-icons) (MIT), bundled at build time.

Live electricity data is fetched at runtime from the [Gridomics API](https://gridomics.com/api)
(based on the ENTSO-E Transparency Platform and IPCC AR5 emission factors). Licence: "Data: see
[methodology](https://gridomics.com/methodology)", attribution "data via Gridomics" required. It is not stored in this repository.
