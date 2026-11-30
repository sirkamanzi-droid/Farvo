# Sentinel-2 satellite layer

Omulimi's farm map can request true-colour Sentinel-2 L2A tiles through the Copernicus Data Space Sentinel Hub Process API. The tile proxy keeps OAuth credentials on the server and caches rendered tiles at Vercel's edge.

## Required Vercel environment variables

Create a server-side OAuth client in Copernicus Data Space (User Settings → OAuth clients), then add these variables to the Vercel project for Production and Preview:

- `COPERNICUS_CLIENT_ID`
- `COPERNICUS_CLIENT_SECRET`

Do not use `VITE_` prefixes for either value. They must never be exposed to browser code.

After adding both variables, redeploy. The map keeps OpenStreetMap as its default basemap; choose **Sentinel-2 satellite · 10 m** in the layer selector to load satellite imagery.

## Imagery characteristics

- Collection: Sentinel-2 L2A.
- True colour: B04/B03/B02.
- Native spatial resolution: 10 m for these visible bands.
- Selection window: most recent 120 days, preferring the least cloudy acquisition (maximum scene cloud cover 60%).
- Tiles are rendered at 256 × 256 and cached for one day at the edge.
- Cloud cover, acquisition dates, and actual data availability vary across Uganda. A 10 m sensor resolution does not guarantee cloud-free or recent imagery for every tile.

## Official documentation

- Authentication: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/Authentication.html
- Process API: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/ApiReference.html
- Sentinel-2 L2A true-colour example: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Process/Examples/S2L2A.html
