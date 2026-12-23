Put your pictures here. Until a file exists the site shows a placeholder
(game initials, or a generic coin / gem / crystal / token icon).

games/      - one square icon per game (about 256x256 px)
  fc-mobile.png  pubg-mobile.png  lol-pc.png  wild-rift.png  valorant.png
  rov.png  genshin-impact.png  honkai-star-rail.png  cookierun-classic.png  free-fire.png

currency/   - one picture per in-game currency (transparent PNG, about 128x128 px)
  fc-points.png  fc-silver.png  uc.png  rp.png  wild-cores.png  vp.png
  rov-coupons.png  genesis-crystals.png  oneiric-shards.png
  cookierun-crystals.png  ff-diamonds.png

The file names come from games.cover and packages.image in sql/schema.sql.
To use a different name or format (.jpg/.webp), change it there.
Files starting with _ are the built-in placeholders; leave them.
