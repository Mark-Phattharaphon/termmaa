-- =====================================================================
--  TermMaa — hosted_import.sql   (for the hub's Database tab: Import SQL)
--  GENERATED from schema.sql + routines.sql + security.sql — edit those,
--  not this file.
--
--  Same tables, seed data, procedures, triggers and admin views as the
--  laptop setup, minus what a hosted account cannot do:
--    * no DROP/CREATE DATABASE and no USE  -> imports into the database
--      the hub gave you
--    * no CREATE USER / GRANT              -> the hub's single account is
--      used; admin pages are still limited by users.role in the Node code
--  Re-importing it resets all data (drops and recreates everything).
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;

SET FOREIGN_KEY_CHECKS = 0;
DROP VIEW  IF EXISTS v_admin_orders, v_admin_sales_by_game, v_admin_customers;
DROP TABLE IF EXISTS payments, cart_items, carts, game_id_pass, user_uids, packages, games, users;
SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- users : people who log in to the website (NOT MySQL accounts)
-- ---------------------------------------------------------------------
CREATE TABLE users (
  user_id            INT           NOT NULL AUTO_INCREMENT,
  username           VARCHAR(50)   NOT NULL,
  email              VARCHAR(100)  NOT NULL,
  password_hash      VARCHAR(255)  NOT NULL,          -- bcrypt string (60 chars); never the password
  role               ENUM('user','admin','developer') NOT NULL DEFAULT 'user',
  register_date      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  total_saving       DECIMAL(10,2) NOT NULL DEFAULT 0.00,  -- maintained by trigger (routines.sql)
  total_transactions INT           NOT NULL DEFAULT 0,     -- maintained by trigger (routines.sql)
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email    (email),               -- login is by email
  CONSTRAINT chk_users_saving CHECK (total_saving >= 0),
  CONSTRAINT chk_users_tx     CHECK (total_transactions >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- games
-- ---------------------------------------------------------------------
CREATE TABLE games (
  game_id        INT          NOT NULL AUTO_INCREMENT,
  name           VARCHAR(100) NOT NULL,
  genre          VARCHAR(50)  NULL,
  cover          VARCHAR(255) NULL,                   -- game icon, e.g. images/games/valorant.png
  uid_label      VARCHAR(50)  NOT NULL DEFAULT 'UID', -- what the game calls its ID: 'Riot ID (Name#TAG)', 'Open ID'...
  server_options VARCHAR(200) NULL,                   -- comma list; NULL = game has no server choice
  search_tags    VARCHAR(200) NULL,                   -- extra search words, e.g. 'lol, league'
  PRIMARY KEY (game_id),
  UNIQUE KEY uq_games_name (name)                     -- also the search index:
                                                      -- WHERE name LIKE CONCAT(?, '%') uses it
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- packages : one game has many packages
-- Prices: full_price = original; price_uid / price_game_pass = discounted
-- price for each top-up method (NULL = method not offered for this pack).
-- ---------------------------------------------------------------------
CREATE TABLE packages (
  package_id      INT           NOT NULL AUTO_INCREMENT,
  game_id         INT           NOT NULL,
  name            VARCHAR(100)  NOT NULL,
  currency_amount INT           NOT NULL,             -- total incl. bonus, e.g. 325
  currency_name   VARCHAR(30)   NOT NULL,             -- e.g. 'UC'
  image           VARCHAR(255)  NULL,                 -- currency picture, e.g. images/currency/uc.png
  details         TEXT          NULL,
  full_price      DECIMAL(10,2) NOT NULL,
  price_uid       DECIMAL(10,2) NULL,
  price_game_pass DECIMAL(10,2) NULL,
  is_active       BOOLEAN       NOT NULL DEFAULT TRUE, -- hide instead of DELETE (keeps history)
  PRIMARY KEY (package_id),
  UNIQUE KEY uq_packages_game_name (game_id, name),
  CONSTRAINT fk_packages_game FOREIGN KEY (game_id)
    REFERENCES games (game_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT chk_pkg_amount     CHECK (currency_amount > 0),
  CONSTRAINT chk_pkg_full       CHECK (full_price > 0),
  CONSTRAINT chk_pkg_uid_price  CHECK (price_uid IS NULL
                                       OR (price_uid > 0 AND price_uid <= full_price)),
  CONSTRAINT chk_pkg_pass_price CHECK (price_game_pass IS NULL
                                       OR (price_game_pass > 0 AND price_game_pass <= full_price)),
  CONSTRAINT chk_pkg_has_method CHECK (price_uid IS NOT NULL OR price_game_pass IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- user_uids : a player's saved UID for a game (weak entity of users+games)
-- ---------------------------------------------------------------------
CREATE TABLE user_uids (
  id         INT          NOT NULL AUTO_INCREMENT,
  user_id    INT          NOT NULL,
  game_id    INT          NOT NULL,
  uid        VARCHAR(100) NOT NULL,
  server     VARCHAR(50)  NULL,                       -- Server / Zone
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_uid_per_user_game (user_id, game_id, uid),
  CONSTRAINT fk_uids_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_uids_game FOREIGN KEY (game_id)
    REFERENCES games (game_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- game_id_pass : a player's in-game login for a game (weak entity)
-- password_enc holds AES-256-GCM output produced in Node, stored as
-- 'iv:authTag:ciphertext' (base64). The key lives only in .env, so a
-- leaked copy of this table does not reveal anyone's game password.
-- ---------------------------------------------------------------------
CREATE TABLE game_id_pass (
  id             INT          NOT NULL AUTO_INCREMENT,
  user_id        INT          NOT NULL,
  game_id        INT          NOT NULL,
  username_email VARCHAR(100) NOT NULL,
  password_enc   VARCHAR(512) NOT NULL,
  ingame_name    VARCHAR(100) NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_login_per_user_game (user_id, game_id, username_email),
  CONSTRAINT fk_idpass_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_idpass_game FOREIGN KEY (game_id)
    REFERENCES games (game_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- carts : 1 user has many carts; at most ONE 'open' cart per user.
-- open_owner is user_id while the cart is open and NULL afterwards;
-- UNIQUE ignores NULLs, so only one open cart per user is allowed.
-- ---------------------------------------------------------------------
CREATE TABLE carts (
  cart_id        INT      NOT NULL AUTO_INCREMENT,
  user_id        INT      NOT NULL,
  status         ENUM('open','checked_out') NOT NULL DEFAULT 'open',
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  checked_out_at DATETIME NULL,
  open_owner     INT AS (CASE WHEN status = 'open' THEN user_id END) STORED,
  PRIMARY KEY (cart_id),
  UNIQUE KEY uq_one_open_cart (open_owner),
  KEY idx_carts_user (user_id, created_at),
  CONSTRAINT fk_carts_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- cart_items : disjoint subtypes (UID item | ID/PASS item) in one table.
-- Exactly one of user_uid_id / game_id_pass_id is set (CHECK below).
-- Prices are copied in when the item is added, so later price changes
-- never alter past orders or a user's Total Saving.
-- status: InCart -> Processing (paid, trigger) -> Completed / Failed (admin)
-- ---------------------------------------------------------------------
CREATE TABLE cart_items (
  cart_item_id        INT           NOT NULL AUTO_INCREMENT,
  cart_id             INT           NOT NULL,
  package_id          INT           NOT NULL,
  user_uid_id         INT           NULL,
  game_id_pass_id     INT           NULL,
  quantity            INT           NOT NULL DEFAULT 1,
  unit_price          DECIMAL(10,2) NOT NULL,         -- discounted price paid per unit
  full_price_snapshot DECIMAL(10,2) NOT NULL,         -- original price per unit
  status              ENUM('InCart','Processing','Completed','Failed') NOT NULL DEFAULT 'InCart',
  PRIMARY KEY (cart_item_id),
  KEY idx_items_cart (cart_id),
  CONSTRAINT fk_items_cart    FOREIGN KEY (cart_id)
    REFERENCES carts (cart_id) ON DELETE RESTRICT,
  CONSTRAINT fk_items_package FOREIGN KEY (package_id)
    REFERENCES packages (package_id) ON DELETE RESTRICT,
  CONSTRAINT fk_items_uid     FOREIGN KEY (user_uid_id)
    REFERENCES user_uids (id) ON DELETE RESTRICT,
  CONSTRAINT fk_items_idpass  FOREIGN KEY (game_id_pass_id)
    REFERENCES game_id_pass (id) ON DELETE RESTRICT,
  CONSTRAINT chk_items_one_method CHECK ((user_uid_id IS NULL) <> (game_id_pass_id IS NULL)),
  CONSTRAINT chk_items_qty        CHECK (quantity BETWEEN 1 AND 99),
  CONSTRAINT chk_items_price      CHECK (unit_price > 0 AND unit_price <= full_price_snapshot)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- payments : 1 payment pays for exactly 1 cart (cart_id UNIQUE)
-- amount is calculated by sp_checkout, never sent from the browser.
-- ---------------------------------------------------------------------
CREATE TABLE payments (
  payment_id INT           NOT NULL AUTO_INCREMENT,
  cart_id    INT           NOT NULL,
  user_id    INT           NOT NULL,
  amount     DECIMAL(10,2) NOT NULL,
  ref_num    VARCHAR(100)  NOT NULL,
  status     ENUM('Pending','Paid','Failed') NOT NULL DEFAULT 'Pending',
  created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at    DATETIME      NULL,                      -- set when status becomes 'Paid'
  PRIMARY KEY (payment_id),
  UNIQUE KEY uq_payments_cart (cart_id),
  UNIQUE KEY uq_payments_ref  (ref_num),
  KEY idx_payments_user_date (user_id, created_at),   -- purchase-history query
  CONSTRAINT fk_payments_cart FOREIGN KEY (cart_id)
    REFERENCES carts (cart_id) ON DELETE RESTRICT,
  CONSTRAINT fk_payments_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT chk_payments_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- =====================================================================
--  SEED DATA — real games, package amounts and THB prices (Oct 2026).
--  Prices are a demo snapshot; edit them here if your group wants others.
-- =====================================================================

-- Demo accounts. Hashes made with:  node -e "require('bcryptjs').hash('<pw>',10).then(console.log)"
--   demo@termmaa.test  / user1234   (user)
--   admin@termmaa.test / admin1234  (admin)
--   dev@termmaa.test   / dev12345   (developer)
INSERT INTO users (username, email, password_hash, role) VALUES
  ('demo',  'demo@termmaa.test',  '$2a$10$LLELIicYieaqUivh.TS1bO0tGvzc0LgMkfpH5tC22VY/HxVGOFfDS', 'user'),
  ('admin', 'admin@termmaa.test', '$2a$10$Ai4EkXYQN5sy2as8r1vd9Oofs44mHuCr.jUaeHK91zet7UCOk.FqC', 'admin'),
  ('dev',   'dev@termmaa.test',   '$2a$10$Lmt0BfNHyE.pdhZ1CpQaOOhVM/qXcWR61uZR0tHwvapI2o5zWUTjS', 'developer');

-- 10 games / 65 packages.
-- price_uid       = market price in THB, rounded to whole baht:
--                     EA Sports FC Mobile -> the group's reference screenshot
--                     most games          -> Joytify Thailand price list, 29 Oct 2026
--                     Genshin Impact      -> same HoYoverse tiers as Honkai: Star Rail
--                     CookieRun Classic   -> cookierun.wiki USD prices x 33 THB/USD
-- full_price      = round(price_uid / 0.85)  demo "before discount" price (~15% OFF badge)
-- price_game_pass = floor(price_uid * 0.95)  ID/PASS top-up is 5% cheaper
-- cover / image   = picture files the group puts in images/games and images/currency;
--                   the site shows a built-in placeholder until a file exists.
INSERT INTO games (game_id, name, genre, uid_label, server_options, search_tags, cover) VALUES
  (1, 'EA Sports FC Mobile', 'Football', 'User ID', NULL, 'fc, fifa, ea, football', 'images/games/fc-mobile.png'),
  (2, 'PUBG Mobile', 'Battle Royale', 'Player ID', NULL, 'pubg, pubgm, uc', 'images/games/pubg-mobile.png'),
  (3, 'League of Legends (PC)', 'MOBA · PC', 'Riot ID (Name#TAG)', NULL, 'lol, league, riot, rp, pc', 'images/games/lol-pc.png'),
  (4, 'League of Legends: Wild Rift', 'MOBA · Mobile', 'Riot ID (Name#TAG)', NULL, 'lol, wild rift, wr, riot, league', 'images/games/wild-rift.png'),
  (5, 'Valorant', 'Tactical Shooter · PC', 'Riot ID (Name#TAG)', NULL, 'valo, vp, riot', 'images/games/valorant.png'),
  (6, 'RoV Mobile', 'MOBA · Mobile', 'Open ID', NULL, 'rov, arena of valor, aov, garena', 'images/games/rov.png'),
  (7, 'Genshin Impact', 'Open-world RPG', 'UID', 'Asia,America,Europe,TW_HK_MO', 'genshin, hoyoverse, mihoyo', 'images/games/genshin-impact.png'),
  (8, 'Honkai: Star Rail', 'Turn-based RPG', 'UID', 'Asia,America,Europe,TW_HK_MO', 'hsr, honkai, star rail, hoyoverse', 'images/games/honkai-star-rail.png'),
  (9, 'CookieRun Classic', 'Endless Runner', 'Player ID', NULL, 'cookie, cookierun, cookie run, devsisters', 'images/games/cookierun-classic.png'),
  (10, 'Free Fire', 'Battle Royale', 'Player ID', NULL, 'ff, freefire, garena', 'images/games/free-fire.png');

INSERT INTO packages (game_id, name, currency_amount, currency_name, image, full_price, price_uid, price_game_pass) VALUES
  (1, '40 FC Points', 40, 'FC Points', 'images/currency/fc-points.png', 19.00, 16.00, 15.00),
  (1, '39 Silver', 39, 'Silver', 'images/currency/fc-silver.png', 19.00, 16.00, 15.00),
  (1, '99 Silver', 99, 'Silver', 'images/currency/fc-silver.png', 42.00, 36.00, 34.00),
  (1, '100 FC Points', 100, 'FC Points', 'images/currency/fc-points.png', 42.00, 36.00, 34.00),
  (1, '520 FC Points', 520, 'FC Points', 'images/currency/fc-points.png', 212.00, 180.00, 171.00),
  (1, '1070 FC Points', 1070, 'FC Points', 'images/currency/fc-points.png', 409.00, 348.00, 330.00),
  (1, '2200 FC Points', 2200, 'FC Points', 'images/currency/fc-points.png', 840.00, 714.00, 678.00),
  (1, '5750 FC Points', 5750, 'FC Points', 'images/currency/fc-points.png', 2059.00, 1750.00, 1662.00),
  (1, '12000 FC Points', 12000, 'FC Points', 'images/currency/fc-points.png', 4212.00, 3580.00, 3401.00),
  (2, '60 UC', 60, 'UC', 'images/currency/uc.png', 35.00, 30.00, 28.00),
  (2, '300 + 25 UC', 325, 'UC', 'images/currency/uc.png', 175.00, 149.00, 141.00),
  (2, '660 + 60 UC', 720, 'UC', 'images/currency/uc.png', 399.00, 339.00, 322.00),
  (2, '1500 + 300 UC', 1800, 'UC', 'images/currency/uc.png', 876.00, 745.00, 707.00),
  (2, '3000 + 850 UC', 3850, 'UC', 'images/currency/uc.png', 1764.00, 1499.00, 1424.00),
  (2, '6000 + 2100 UC', 8100, 'UC', 'images/currency/uc.png', 3592.00, 3053.00, 2900.00),
  (3, '575 RP', 575, 'RP', 'images/currency/rp.png', 154.00, 131.00, 124.00),
  (3, '1380 RP', 1380, 'RP', 'images/currency/rp.png', 344.00, 292.00, 277.00),
  (3, '2800 RP', 2800, 'RP', 'images/currency/rp.png', 662.00, 563.00, 534.00),
  (3, '4500 RP', 4500, 'RP', 'images/currency/rp.png', 1052.00, 894.00, 849.00),
  (3, '6500 RP', 6500, 'RP', 'images/currency/rp.png', 1475.00, 1254.00, 1191.00),
  (3, '13500 RP', 13500, 'RP', 'images/currency/rp.png', 3006.00, 2555.00, 2427.00),
  (4, '425 Wild Cores', 425, 'Wild Cores', 'images/currency/wild-cores.png', 178.00, 151.00, 143.00),
  (4, '1000 Wild Cores', 1000, 'Wild Cores', 'images/currency/wild-cores.png', 402.00, 342.00, 324.00),
  (4, '1850 Wild Cores', 1850, 'Wild Cores', 'images/currency/wild-cores.png', 709.00, 603.00, 572.00),
  (4, '3275 Wild Cores', 3275, 'Wild Cores', 'images/currency/wild-cores.png', 1242.00, 1056.00, 1003.00),
  (4, '4800 Wild Cores', 4800, 'Wild Cores', 'images/currency/wild-cores.png', 1774.00, 1508.00, 1432.00),
  (4, '10000 Wild Cores', 10000, 'Wild Cores', 'images/currency/wild-cores.png', 3547.00, 3015.00, 2864.00),
  (5, '475 VP', 475, 'VP', 'images/currency/vp.png', 148.00, 126.00, 119.00),
  (5, '1000 VP', 1000, 'VP', 'images/currency/vp.png', 296.00, 252.00, 239.00),
  (5, '2050 VP', 2050, 'VP', 'images/currency/vp.png', 594.00, 505.00, 479.00),
  (5, '3650 VP', 3650, 'VP', 'images/currency/vp.png', 1051.00, 893.00, 848.00),
  (5, '5350 VP', 5350, 'VP', 'images/currency/vp.png', 1508.00, 1282.00, 1217.00),
  (5, '11000 VP', 11000, 'VP', 'images/currency/vp.png', 3015.00, 2563.00, 2434.00),
  (6, '24 Coupons', 24, 'Coupons', 'images/currency/rov-coupons.png', 24.00, 20.00, 19.00),
  (6, '60 Coupons', 60, 'Coupons', 'images/currency/rov-coupons.png', 60.00, 51.00, 48.00),
  (6, '110 Coupons', 110, 'Coupons', 'images/currency/rov-coupons.png', 107.00, 91.00, 86.00),
  (6, '220 Coupons', 220, 'Coupons', 'images/currency/rov-coupons.png', 213.00, 181.00, 171.00),
  (6, '620 Coupons', 620, 'Coupons', 'images/currency/rov-coupons.png', 598.00, 508.00, 482.00),
  (6, '1240 Coupons', 1240, 'Coupons', 'images/currency/rov-coupons.png', 1194.00, 1015.00, 964.00),
  (7, '60 Genesis Crystals', 60, 'Genesis Crystals', 'images/currency/genesis-crystals.png', 35.00, 30.00, 28.00),
  (7, '300 + 30 Genesis Crystals', 330, 'Genesis Crystals', 'images/currency/genesis-crystals.png', 144.00, 122.00, 115.00),
  (7, '980 + 110 Genesis Crystals', 1090, 'Genesis Crystals', 'images/currency/genesis-crystals.png', 432.00, 367.00, 348.00),
  (7, '1980 + 260 Genesis Crystals', 2240, 'Genesis Crystals', 'images/currency/genesis-crystals.png', 928.00, 789.00, 749.00),
  (7, '3280 + 600 Genesis Crystals', 3880, 'Genesis Crystals', 'images/currency/genesis-crystals.png', 1428.00, 1214.00, 1153.00),
  (7, '6480 + 1600 Genesis Crystals', 8080, 'Genesis Crystals', 'images/currency/genesis-crystals.png', 2861.00, 2432.00, 2310.00),
  (8, '60 Oneiric Shards', 60, 'Oneiric Shards', 'images/currency/oneiric-shards.png', 35.00, 30.00, 28.00),
  (8, '300 + 30 Oneiric Shards', 330, 'Oneiric Shards', 'images/currency/oneiric-shards.png', 144.00, 122.00, 115.00),
  (8, '980 + 110 Oneiric Shards', 1090, 'Oneiric Shards', 'images/currency/oneiric-shards.png', 432.00, 367.00, 348.00),
  (8, '1980 + 260 Oneiric Shards', 2240, 'Oneiric Shards', 'images/currency/oneiric-shards.png', 928.00, 789.00, 749.00),
  (8, '3280 + 600 Oneiric Shards', 3880, 'Oneiric Shards', 'images/currency/oneiric-shards.png', 1428.00, 1214.00, 1153.00),
  (8, '6480 + 1600 Oneiric Shards', 8080, 'Oneiric Shards', 'images/currency/oneiric-shards.png', 2861.00, 2432.00, 2310.00),
  (9, '20 Crystals', 20, 'Crystals', 'images/currency/cookierun-crystals.png', 78.00, 66.00, 62.00),
  (9, '55 Crystals', 55, 'Crystals', 'images/currency/cookierun-crystals.png', 194.00, 165.00, 156.00),
  (9, '127 Crystals', 127, 'Crystals', 'images/currency/cookierun-crystals.png', 427.00, 363.00, 344.00),
  (9, '300 Crystals', 300, 'Crystals', 'images/currency/cookierun-crystals.png', 971.00, 825.00, 783.00),
  (9, '585 Crystals', 585, 'Crystals', 'images/currency/cookierun-crystals.png', 1747.00, 1485.00, 1410.00),
  (9, '1092 Crystals', 1092, 'Crystals', 'images/currency/cookierun-crystals.png', 3028.00, 2574.00, 2445.00),
  (10, '33 Diamonds', 33, 'Diamonds', 'images/currency/ff-diamonds.png', 12.00, 10.00, 9.00),
  (10, '58 Diamonds', 58, 'Diamonds', 'images/currency/ff-diamonds.png', 25.00, 21.00, 19.00),
  (10, '172 Diamonds', 172, 'Diamonds', 'images/currency/ff-diamonds.png', 60.00, 51.00, 48.00),
  (10, '310 Diamonds', 310, 'Diamonds', 'images/currency/ff-diamonds.png', 108.00, 92.00, 87.00),
  (10, '517 Diamonds', 517, 'Diamonds', 'images/currency/ff-diamonds.png', 181.00, 154.00, 146.00),
  (10, '1052 Diamonds', 1052, 'Diamonds', 'images/currency/ff-diamonds.png', 362.00, 308.00, 292.00),
  (10, '1801 Diamonds', 1801, 'Diamonds', 'images/currency/ff-diamonds.png', 605.00, 514.00, 488.00),
  (10, '3698 Diamonds', 3698, 'Diamonds', 'images/currency/ff-diamonds.png', 1208.00, 1027.00, 975.00);

-- =====================================================================
--  ADMIN VIEWS (from security.sql)
-- =====================================================================
-- ---------------------------------------------------------------------
-- Admin views (no email, no password_hash anywhere)
-- ---------------------------------------------------------------------

-- One row per purchased item, with everything needed to fulfil it.
-- password_enc is still AES-encrypted here; only the Node admin route
-- holds the key to decrypt it at the moment staff perform the top-up.
CREATE OR REPLACE VIEW v_admin_orders AS
SELECT  p.payment_id,
        p.ref_num,
        p.status            AS payment_status,
        p.amount            AS payment_amount,
        p.created_at        AS ordered_at,
        p.paid_at,
        u.user_id,
        u.username,
        ci.cart_item_id,
        g.name              AS game,
        pk.name             AS package,
        pk.currency_amount,
        pk.currency_name,
        ci.quantity,
        ci.unit_price,
        ci.full_price_snapshot,
        ci.status           AS item_status,
        -- explicit collation: lets  WHERE method = 'IDPASS'  work from any client
        -- (Workbench and the Node driver use different default collations)
        CONVERT(CASE WHEN ci.user_uid_id IS NOT NULL THEN 'UID' ELSE 'IDPASS' END USING utf8mb4)
          COLLATE utf8mb4_0900_ai_ci AS method,
        uu.uid,
        uu.server,
        gp.username_email   AS game_login,
        gp.ingame_name,
        gp.password_enc     AS game_password_enc
FROM payments      p
JOIN users         u  ON u.user_id     = p.user_id
JOIN cart_items    ci ON ci.cart_id    = p.cart_id
JOIN packages      pk ON pk.package_id = ci.package_id
JOIN games         g  ON g.game_id     = pk.game_id
LEFT JOIN user_uids    uu ON uu.id = ci.user_uid_id
LEFT JOIN game_id_pass gp ON gp.id = ci.game_id_pass_id;

-- Sales per game (Paid payments only; items staff marked Failed are not
-- counted, because those top-ups were not delivered).
CREATE OR REPLACE VIEW v_admin_sales_by_game AS
SELECT  g.game_id,
        g.name                                                AS game,
        COUNT(DISTINCT s.payment_id)                          AS paid_orders,
        COALESCE(SUM(s.quantity), 0)                          AS packages_sold,
        COALESCE(SUM(s.quantity * s.unit_price), 0)           AS revenue,
        COALESCE(SUM(s.quantity * (s.full_price_snapshot - s.unit_price)), 0) AS discount_given
FROM games g
LEFT JOIN (   -- every item that belongs to a Paid payment
        SELECT pk.game_id, p.payment_id, ci.quantity, ci.unit_price, ci.full_price_snapshot
        FROM cart_items ci
        JOIN packages   pk ON pk.package_id = ci.package_id
        JOIN payments   p  ON p.cart_id = ci.cart_id AND p.status = 'Paid'
        WHERE ci.status <> 'Failed'
     ) s ON s.game_id = g.game_id
GROUP BY g.game_id, g.name;

-- Customer statistics without personal details.
CREATE OR REPLACE VIEW v_admin_customers AS
SELECT  user_id,
        username,
        role,
        register_date,
        total_saving,
        total_transactions
FROM users;

-- =====================================================================
--  STORED PROCEDURES (from routines.sql)
-- =====================================================================

DROP PROCEDURE IF EXISTS sp_add_to_cart;
DROP PROCEDURE IF EXISTS sp_checkout;
DROP TRIGGER   IF EXISTS trg_payment_guard;
DROP TRIGGER   IF EXISTS trg_payment_paid;
DROP TRIGGER   IF EXISTS trg_item_failed;

DELIMITER $$

-- ---------------------------------------------------------------------
-- sp_add_to_cart
--   p_user_id       logged-in user (from the session, never the browser)
--   p_package_id    package chosen
--   p_method        'UID' or 'IDPASS'
--   p_method_ref_id user_uids.id (UID) or game_id_pass.id (IDPASS)
--   p_qty           1..99
-- Returns one row: cart_id, cart_item_id, quantity
--
-- Note: this procedure runs its own transaction, so call it on its own,
-- not inside another transaction in Node.
-- ---------------------------------------------------------------------
CREATE PROCEDURE sp_add_to_cart(
  IN p_user_id       INT,
  IN p_package_id    INT,
  IN p_method        VARCHAR(10),
  IN p_method_ref_id INT,
  IN p_qty           INT
)
BEGIN
  DECLARE v_game_id  INT;
  DECLARE v_active   BOOLEAN;
  DECLARE v_full     DECIMAL(10,2);
  DECLARE v_price    DECIMAL(10,2);
  DECLARE v_owner_ok INT DEFAULT 0;
  DECLARE v_cart_id  INT;
  DECLARE v_item_id  INT;
  DECLARE v_cur_qty  INT;

  -- Any error (ours or MySQL's): undo everything, then pass the error on.
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  SET p_method = UPPER(p_method);

  START TRANSACTION;

  -- 1. Basic input checks
  IF p_qty IS NULL OR p_qty < 1 OR p_qty > 99 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Quantity must be between 1 and 99.';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('UID','IDPASS') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Top-up method must be UID or IDPASS.';
  END IF;

  -- 2. Package must exist, be on sale, and offer this method
  SELECT game_id, is_active, full_price,
         CASE WHEN p_method = 'UID' THEN price_uid ELSE price_game_pass END
    INTO v_game_id, v_active, v_full, v_price
    FROM packages
   WHERE package_id = p_package_id;

  IF v_game_id IS NULL OR v_active = FALSE THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This package is not available.';
  END IF;
  IF v_price IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This package cannot be bought with that top-up method.';
  END IF;

  -- 3. The UID / ID-PASS record must belong to THIS user AND THIS game
  --    (a CHECK constraint cannot look at other tables, so we do it here)
  IF p_method = 'UID' THEN
    SELECT COUNT(*) INTO v_owner_ok FROM user_uids
     WHERE id = p_method_ref_id AND user_id = p_user_id AND game_id = v_game_id;
  ELSE
    SELECT COUNT(*) INTO v_owner_ok FROM game_id_pass
     WHERE id = p_method_ref_id AND user_id = p_user_id AND game_id = v_game_id;
  END IF;
  IF v_owner_ok = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'That game account does not belong to you or to this game.';
  END IF;

  -- 4. Find the user's open cart (lock it), or create one
  SELECT cart_id INTO v_cart_id
    FROM carts
   WHERE user_id = p_user_id AND status = 'open'
   FOR UPDATE;

  IF v_cart_id IS NULL THEN
    INSERT INTO carts (user_id) VALUES (p_user_id);
    SET v_cart_id = LAST_INSERT_ID();
  END IF;

  -- 5. Same package + same game account already in cart? -> add to quantity
  SELECT cart_item_id, quantity INTO v_item_id, v_cur_qty
    FROM cart_items
   WHERE cart_id    = v_cart_id
     AND package_id = p_package_id
     AND (   (p_method = 'UID'    AND user_uid_id     = p_method_ref_id)
          OR (p_method = 'IDPASS' AND game_id_pass_id = p_method_ref_id))
   LIMIT 1
   FOR UPDATE;

  IF v_item_id IS NOT NULL THEN
    IF v_cur_qty + p_qty > 99 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Quantity must be between 1 and 99.';
    END IF;
    UPDATE cart_items
       SET quantity = quantity + p_qty
     WHERE cart_item_id = v_item_id;
  ELSE
    -- Prices are copied in now, so later price changes do not affect this order
    INSERT INTO cart_items
      (cart_id, package_id, user_uid_id, game_id_pass_id,
       quantity, unit_price, full_price_snapshot)
    VALUES
      (v_cart_id, p_package_id,
       IF(p_method = 'UID',    p_method_ref_id, NULL),
       IF(p_method = 'IDPASS', p_method_ref_id, NULL),
       p_qty, v_price, v_full);
    SET v_item_id = LAST_INSERT_ID();
  END IF;

  COMMIT;

  SELECT v_cart_id AS cart_id,
         v_item_id AS cart_item_id,
         (SELECT quantity FROM cart_items WHERE cart_item_id = v_item_id) AS quantity;
END$$

-- ---------------------------------------------------------------------
-- sp_checkout
--   p_user_id  logged-in user
--   p_ref_num  payment reference; pass NULL to have one generated
-- Returns one row: payment_id, cart_id, amount, ref_num, status
--
-- The amount is calculated HERE from the cart, so a user cannot pay
-- less by editing the price in the browser.
-- ---------------------------------------------------------------------
CREATE PROCEDURE sp_checkout(
  IN p_user_id INT,
  IN p_ref_num VARCHAR(100)
)
BEGIN
  DECLARE v_cart_id    INT;
  DECLARE v_item_count INT DEFAULT 0;
  DECLARE v_inactive   INT DEFAULT 0;
  DECLARE v_amount     DECIMAL(10,2);
  DECLARE v_payment_id INT;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  START TRANSACTION;

  -- 1. Lock the user's open cart so it cannot change while we total it
  SELECT cart_id INTO v_cart_id
    FROM carts
   WHERE user_id = p_user_id AND status = 'open'
   FOR UPDATE;

  IF v_cart_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Your cart is empty.';
  END IF;

  -- 2. Lock the items and total them up
  SELECT COUNT(*), SUM(quantity * unit_price)
    INTO v_item_count, v_amount
    FROM cart_items
   WHERE cart_id = v_cart_id
   FOR UPDATE;

  IF v_item_count = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Your cart is empty.';
  END IF;

  -- 3. Refuse if a package was taken off sale after it was added
  SELECT COUNT(*) INTO v_inactive
    FROM cart_items ci
    JOIN packages   p ON p.package_id = ci.package_id
   WHERE ci.cart_id = v_cart_id AND p.is_active = FALSE;

  IF v_inactive > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A package in your cart is no longer available. Please remove it.';
  END IF;

  -- 4. Create the Pending payment
  INSERT INTO payments (cart_id, user_id, amount, ref_num)
  VALUES (v_cart_id, p_user_id, v_amount,
          COALESCE(p_ref_num,
                   CONCAT('TM', DATE_FORMAT(NOW(), '%Y%m%d%H%i%s'), LPAD(v_cart_id, 6, '0'))));
  SET v_payment_id = LAST_INSERT_ID();

  -- 5. Close the cart (the next sp_add_to_cart starts a new one)
  UPDATE carts
     SET status = 'checked_out', checked_out_at = NOW()
   WHERE cart_id = v_cart_id;

  COMMIT;

  SELECT payment_id, cart_id, amount, ref_num, status
    FROM payments
   WHERE payment_id = v_payment_id;
END$$

DELIMITER ;

-- =====================================================================
--  TRIGGERS (from routines.sql) — last on purpose.
--  If the import stops here with ERROR 1419 ("You do not have the SUPER
--  privilege and binary logging is enabled"), everything above is already
--  loaded. Ask the instructor to enable log_bin_trust_function_creators,
--  then run just this TRIGGERS part again.
-- =====================================================================
DELIMITER $$

-- ---------------------------------------------------------------------
-- trg_payment_guard  (BEFORE UPDATE ON payments)
--   * A payment that is already Paid or Failed can never change again
--     -> paying the same order twice is impossible.
--   * cart_id, user_id and amount can never be edited (amount comes
--     only from sp_checkout).
--   * Only Pending -> Paid and Pending -> Failed are allowed.
--   * Stamps paid_at at the moment the payment becomes Paid.
-- ---------------------------------------------------------------------
CREATE TRIGGER trg_payment_guard
BEFORE UPDATE ON payments
FOR EACH ROW
BEGIN
  IF OLD.status <> 'Pending' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This payment is already finalised and cannot be changed.';
  END IF;

  IF NEW.cart_id <> OLD.cart_id
     OR NEW.user_id <> OLD.user_id
     OR NEW.amount  <> OLD.amount
     OR NEW.ref_num <> OLD.ref_num THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment cart, user, amount and reference cannot be changed.';
  END IF;

  IF NEW.status = 'Paid' THEN
    SET NEW.paid_at = NOW();
  END IF;
END$$

-- ---------------------------------------------------------------------
-- trg_payment_paid  (AFTER UPDATE ON payments)
-- Replaces the proposal's AFTER INSERT trigger: at INSERT time the
-- payment is only Pending, so savings must wait until it is Paid.
--   Pending -> Paid  : user's total_saving += sum((full - paid) * qty)
--                      user's total_transactions += 1
--                      cart items InCart -> Processing
--   Pending -> Failed: cart items InCart -> Failed
-- ---------------------------------------------------------------------
CREATE TRIGGER trg_payment_paid
AFTER UPDATE ON payments
FOR EACH ROW
BEGIN
  IF OLD.status = 'Pending' AND NEW.status = 'Paid' THEN
    UPDATE users
       SET total_saving = total_saving + (
             SELECT COALESCE(SUM((full_price_snapshot - unit_price) * quantity), 0)
               FROM cart_items
              WHERE cart_id = NEW.cart_id),
           total_transactions = total_transactions + 1
     WHERE user_id = NEW.user_id;

    UPDATE cart_items
       SET status = 'Processing'
     WHERE cart_id = NEW.cart_id AND status = 'InCart';

  ELSEIF OLD.status = 'Pending' AND NEW.status = 'Failed' THEN
    UPDATE cart_items
       SET status = 'Failed'
     WHERE cart_id = NEW.cart_id AND status = 'InCart';
  END IF;
END$$


-- ---------------------------------------------------------------------
-- trg_item_failed  (AFTER UPDATE ON cart_items)
-- An item becomes Processing only after its payment is Paid, and at that
-- moment trg_payment_paid added its discount to the user's Total Save.
-- If staff then mark it Failed (the top-up could not be delivered), the
-- player did not really save that money, so it is taken back off:
--   total_saving -= (full_price_snapshot - unit_price) * quantity
-- Only Processing -> Failed counts. InCart -> Failed (an unpaid payment
-- that failed) never added anything, so it changes nothing.
-- GREATEST(0, ...) keeps the CHECK total_saving >= 0 safe.
-- The admin's MySQL account cannot UPDATE users itself; the trigger runs
-- with its creator's rights, which is why this lives in the database.
-- ---------------------------------------------------------------------
CREATE TRIGGER trg_item_failed
AFTER UPDATE ON cart_items
FOR EACH ROW
BEGIN
  IF OLD.status = 'Processing' AND NEW.status = 'Failed' THEN
    UPDATE users u
      JOIN carts c ON c.user_id = u.user_id
       SET u.total_saving = GREATEST(0,
             u.total_saving - (NEW.full_price_snapshot - NEW.unit_price) * NEW.quantity)
     WHERE c.cart_id = NEW.cart_id;
  END IF;
END$$

DELIMITER ;
