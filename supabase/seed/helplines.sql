-- Helplines (Section 12.3). ALL ROWS ARE UNVERIFIED (verified_at null): an admin must verify
-- every number before launch. 'XX' = global fallback shown everywhere.
-- Rerunnable: only seed when the table is empty so admin edits are never overwritten.
insert into helplines (country, category, name, phone, url, hours, languages)
select * from (values
  ('XX','general_crisis','Find A Helpline (international directory)', null, 'https://findahelpline.com', '24/7', array['en']),
  ('XX','ambulance','Your local emergency number', null, null, '24/7', null::text[]),
  ('LK','general_crisis','CCCline Sri Lanka', '1333', null, '24/7', array['si','ta','en']),
  ('LK','general_crisis','National Mental Health Helpline (NIMH)', '1926', null, '24/7', array['si','ta','en']),
  ('LK','child_protection','National Child Protection Authority', '1929', null, '24/7', array['si','ta','en']),
  ('LK','police','Police emergency', '119', null, '24/7', array['si','ta','en']),
  ('LK','ambulance','Suwa Seriya ambulance', '1990', null, '24/7', array['si','ta','en']),
  ('LK','general_crisis','Sumithrayo (emotional support)', null, 'https://sumithrayo.org', null, array['si','ta','en']),
  ('US','general_crisis','988 Suicide & Crisis Lifeline', '988', 'https://988lifeline.org', '24/7', array['en','es']),
  ('GB','general_crisis','Samaritans', '116 123', 'https://www.samaritans.org', '24/7', array['en']),
  ('IN','general_crisis','Tele-MANAS', '14416', null, '24/7', array['hi','en','ta','bn'])
) as v(country, category, name, phone, url, hours, languages)
where not exists (select 1 from helplines);
