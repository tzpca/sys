ALTER TABLE properties ADD COLUMN latitude REAL;
ALTER TABLE properties ADD COLUMN longitude REAL;
ALTER TABLE properties ADD COLUMN geometry_geojson TEXT;
ALTER TABLE properties ADD COLUMN area_sq_meters REAL;

ALTER TABLE spaces ADD COLUMN area_sq_meters REAL;
