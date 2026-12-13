-- Sinhala & Tamil rules for categories that had English rules only, plus regex rules for Pi/crypto
-- exchange offers (M6). Patterns starting with 're:' are regular expressions (case-insensitive).
-- Each row is inserted only if missing, so this is safe to run on an existing database.
insert into prohibited_rules (category, pattern, language, action)
select v.category, v.pattern, v.language, v.action
from (values
  ('food','කල් ඉකුත් වූ කෑම','si','reject'),('food','ගෙදර හැදූ කෑම','si','reject'),
  ('food','காலாவதியான உணவு','ta','reject'),('food','வீட்டில் சமைத்த உணவு','ta','reject'),
  ('hate_extremism','ත්‍රස්තවාදී','si','reject'),('hate_extremism','අන්තවාදී','si','reject'),
  ('hate_extremism','பயங்கரவாத','ta','reject'),('hate_extremism','தீவிரவாத','ta','reject'),
  ('surveillance','සැඟවුණු කැමරා','si','reject'),('surveillance','ඔත්තු මෘදුකාංග','si','reject'),
  ('surveillance','மறைக்கப்பட்ட கேமரா','ta','reject'),('surveillance','உளவு மென்பொருள்','ta','reject'),
  ('unsafe_products','නැවත කැඳවූ','si','reject'),('unsafe_products','හානි වූ හෙල්මට්','si','reject'),
  ('unsafe_products','திரும்பப் பெறப்பட்ட','ta','reject'),('unsafe_products','சேதமடைந்த தலைக்கவசம்','ta','reject'),
  ('financial','re:\b(?:exchange|swap|trade|sell|buy)\s+(?:my\s+|your\s+|some\s+)?(?:pi|crypto|usdt|bitcoin|btc)\b',null,'reject'),
  ('financial','re:\b(?:pi|crypto|usdt|bitcoin|btc)\s+(?:for|to)\s+(?:cash|money|rupees|rs|lkr|usd|dollars)\b',null,'reject')
) as v(category, pattern, language, action)
where not exists (select 1 from prohibited_rules p where p.category = v.category and p.pattern = v.pattern);
