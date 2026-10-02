-- 0005 taxonomy and profiles: migration batch M3 (spec v1.1 §7, P4).
-- localities, categories, services, homeowner_profiles, professionals and the three professional
-- link tables exactly as 07-TATVA-MVP-DATABASE v1.1 §3.4 and §3.5, except professionals.cover_file_id:
-- the files table arrives with the upload pipeline (P5), so the column exists now and that migration
-- adds its foreign key (as D-P3-19 for data_requests.export_file_id; D-P4-01).

CREATE TYPE category_status     AS ENUM ('draft', 'active', 'inactive');
CREATE TYPE registration_body   AS ENUM ('coa');
CREATE TYPE home_type           AS ENUM ('apartment', 'independent_house', 'villa', 'plot', 'office');
CREATE TYPE home_stage          AS ENUM ('planning', 'under_construction', 'furnishing', 'renovating', 'living');
CREATE TYPE verification_status AS ENUM ('not_started', 'pending', 'needs_more', 'verified', 'rejected', 'suspended');

CREATE TABLE localities (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  city_slug  text        NOT NULL DEFAULT 'gurugram',
  slug       text        NOT NULL,
  name       text        NOT NULL,
  zone       text,
  pincode    text,
  sort_order integer     NOT NULL DEFAULT 0,
  active     boolean     NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT localities_city_slug_uq UNIQUE (city_slug, slug),
  CONSTRAINT localities_slug_ck    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT localities_pincode_ck CHECK (pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$')
);

CREATE TABLE categories (
  id                      uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                    text            NOT NULL,
  name                    text            NOT NULL,
  description             text,
  sort_order              integer         NOT NULL DEFAULT 0,
  status                  category_status NOT NULL DEFAULT 'draft',
  requires_registration   registration_body,
  target_count            integer,
  version                 integer         NOT NULL DEFAULT 1,
  published_at            timestamptz,
  replacement_category_id uuid            REFERENCES categories(id) ON DELETE RESTRICT,
  created_at              timestamptz     NOT NULL DEFAULT now(),
  updated_at              timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT categories_slug_uq     UNIQUE (slug),
  CONSTRAINT categories_slug_ck     CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT categories_target_ck   CHECK (target_count IS NULL OR target_count >= 0),
  CONSTRAINT categories_active_ck   CHECK (status <> 'active' OR published_at IS NOT NULL),
  CONSTRAINT categories_replacement_ck CHECK (replacement_category_id IS NULL OR (status = 'inactive' AND replacement_category_id <> id))
);

CREATE TABLE services (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid        NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  slug        text        NOT NULL,
  name        text        NOT NULL,
  sort_order  integer     NOT NULL DEFAULT 0,
  active      boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT services_category_slug_uq UNIQUE (category_id, slug),
  CONSTRAINT services_slug_ck CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

CREATE TABLE homeowner_profiles (
  user_id               uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  locality_id           uuid        REFERENCES localities(id) ON DELETE RESTRICT,
  interest_category_ids uuid[]      NOT NULL DEFAULT '{}',
  stage                 home_stage,
  home_type             home_type,
  budget_band           text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ho_interests_max_ck CHECK (cardinality(interest_category_ids) <= 16)
);

CREATE TABLE professionals (
  id                          uuid                PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                     uuid                NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  slug                        text                NOT NULL,
  previous_slugs              text[]              NOT NULL DEFAULT '{}',
  display_name                text                NOT NULL,
  business_name               text,
  headline                    text,
  bio                         text,
  primary_category_id         uuid                NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  years_experience            smallint,
  team_size                   smallint,
  gstin                       text,
  coa_registration_no         text,
  coa_checked_at              timestamptz,
  coa_checked_by_staff_id     uuid                REFERENCES staff(id) ON DELETE RESTRICT,
  cover_file_id               uuid,
  verification_status         verification_status NOT NULL DEFAULT 'not_started',
  verified_at                 timestamptz,
  onboarding_step             text,
  onboarding_completed_at     timestamptz,
  profile_missing_items       text[]              NOT NULL DEFAULT '{}',
  last_portfolio_published_at timestamptz,
  publishing_suspended_at     timestamptz,
  first_reply_median_s        integer,
  first_reply_sample_size     integer             NOT NULL DEFAULT 0,
  search_text                 text                GENERATED ALWAYS AS (lower(display_name || ' ' || coalesce(business_name, ''))) STORED,
  created_at                  timestamptz         NOT NULL DEFAULT now(),
  updated_at                  timestamptz         NOT NULL DEFAULT now(),
  deleted_at                  timestamptz,
  CONSTRAINT professionals_user_uq    UNIQUE (user_id),
  CONSTRAINT professionals_slug_uq    UNIQUE (slug),
  CONSTRAINT professionals_slug_ck    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT professionals_prev_slugs_ck CHECK (cardinality(previous_slugs) <= 20 AND NOT (slug = ANY (previous_slugs))),
  CONSTRAINT professionals_name_ck    CHECK (char_length(display_name) BETWEEN 2 AND 80),
  CONSTRAINT professionals_bio_ck     CHECK (bio IS NULL OR char_length(bio) <= 400),
  CONSTRAINT professionals_years_ck   CHECK (years_experience IS NULL OR years_experience BETWEEN 0 AND 70),
  CONSTRAINT professionals_team_ck    CHECK (team_size IS NULL OR team_size >= 1),
  CONSTRAINT professionals_gstin_ck   CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  CONSTRAINT professionals_verified_ck CHECK (verification_status <> 'verified' OR verified_at IS NOT NULL),
  CONSTRAINT professionals_reply_ck   CHECK (first_reply_median_s IS NULL OR first_reply_sample_size >= 10)
);

CREATE TABLE professional_categories (
  professional_id uuid        NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
  category_id     uuid        NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (professional_id, category_id)
);

CREATE TABLE professional_services (
  professional_id uuid        NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
  service_id      uuid        NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (professional_id, service_id)
);

CREATE TABLE professional_localities (
  professional_id uuid        NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
  locality_id     uuid        NOT NULL REFERENCES localities(id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (professional_id, locality_id)
);

CREATE INDEX localities_active_idx        ON localities (city_slug, sort_order) WHERE active;
CREATE INDEX localities_name_trgm         ON localities USING gin (lower(name) gin_trgm_ops);
CREATE INDEX categories_status_idx        ON categories (status, sort_order);
CREATE INDEX categories_name_trgm         ON categories USING gin (lower(name) gin_trgm_ops);
CREATE INDEX services_category_idx        ON services (category_id, sort_order) WHERE active;
CREATE INDEX services_name_trgm           ON services USING gin (lower(name) gin_trgm_ops);
CREATE INDEX ho_profiles_locality_idx     ON homeowner_profiles (locality_id);
CREATE INDEX professionals_discovery_idx  ON professionals (primary_category_id, years_experience) WHERE verification_status = 'verified' AND deleted_at IS NULL;
CREATE INDEX professionals_status_idx     ON professionals (verification_status) WHERE deleted_at IS NULL;
CREATE INDEX professionals_search_trgm    ON professionals USING gin (search_text gin_trgm_ops);
CREATE INDEX professionals_gstin_idx      ON professionals (gstin) WHERE gstin IS NOT NULL;
CREATE INDEX professionals_prev_slugs_gin ON professionals USING gin (previous_slugs);
CREATE INDEX pro_categories_category_idx  ON professional_categories (category_id);
CREATE INDEX pro_services_service_idx     ON professional_services (service_id);
CREATE INDEX pro_localities_locality_idx  ON professional_localities (locality_id);

CREATE TRIGGER localities_set_updated_at    BEFORE UPDATE ON localities         FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER categories_set_updated_at    BEFORE UPDATE ON categories         FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER services_set_updated_at      BEFORE UPDATE ON services           FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER ho_profiles_set_updated_at   BEFORE UPDATE ON homeowner_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER professionals_set_updated_at BEFORE UPDATE ON professionals      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON localities, categories, services, homeowner_profiles, professionals,
  professional_categories, professional_services, professional_localities TO tatva_app, tatva_admin, tatva_worker;
