-- Optional regions (ISO 3166-2). Region is district/city level only and always optional.
-- DECISION: only Sri Lanka's 25 districts are seeded at launch (full ISO 3166-2 is ~5,000 rows);
-- admins add regions for other countries in the Admin panel. Users elsewhere simply skip region.
insert into regions (code, country, names) values
  ('LK-11','LK','{"en":"Colombo","si":"කොළඹ","ta":"கொழும்பு"}'),
  ('LK-12','LK','{"en":"Gampaha","si":"ගම්පහ","ta":"கம்பகா"}'),
  ('LK-13','LK','{"en":"Kalutara","si":"කළුතර","ta":"களுத்துறை"}'),
  ('LK-21','LK','{"en":"Kandy","si":"මහනුවර","ta":"கண்டி"}'),
  ('LK-22','LK','{"en":"Matale","si":"මාතලේ","ta":"மாத்தளை"}'),
  ('LK-23','LK','{"en":"Nuwara Eliya","si":"නුවරඑළිය","ta":"நுவரெலியா"}'),
  ('LK-31','LK','{"en":"Galle","si":"ගාල්ල","ta":"காலி"}'),
  ('LK-32','LK','{"en":"Matara","si":"මාතර","ta":"மாத்தறை"}'),
  ('LK-33','LK','{"en":"Hambantota","si":"හම්බන්තොට","ta":"அம்பாந்தோட்டை"}'),
  ('LK-41','LK','{"en":"Jaffna","si":"යාපනය","ta":"யாழ்ப்பாணம்"}'),
  ('LK-42','LK','{"en":"Kilinochchi","si":"කිලිනොච්චි","ta":"கிளிநொச்சி"}'),
  ('LK-43','LK','{"en":"Mannar","si":"මන්නාරම","ta":"மன்னார்"}'),
  ('LK-44','LK','{"en":"Vavuniya","si":"වවුනියාව","ta":"வவுனியா"}'),
  ('LK-45','LK','{"en":"Mullaitivu","si":"මුලතිව්","ta":"முல்லைத்தீவு"}'),
  ('LK-51','LK','{"en":"Batticaloa","si":"මඩකලපුව","ta":"மட்டக்களப்பு"}'),
  ('LK-52','LK','{"en":"Ampara","si":"අම්පාර","ta":"அம்பாறை"}'),
  ('LK-53','LK','{"en":"Trincomalee","si":"ත්‍රිකුණාමලය","ta":"திருகோணமலை"}'),
  ('LK-61','LK','{"en":"Kurunegala","si":"කුරුණෑගල","ta":"குருநாகல்"}'),
  ('LK-62','LK','{"en":"Puttalam","si":"පුත්තලම","ta":"புத்தளம்"}'),
  ('LK-71','LK','{"en":"Anuradhapura","si":"අනුරාධපුරය","ta":"அனுராதபுரம்"}'),
  ('LK-72','LK','{"en":"Polonnaruwa","si":"පොළොන්නරුව","ta":"பொலன்னறுவை"}'),
  ('LK-81','LK','{"en":"Badulla","si":"බදුල්ල","ta":"பதுளை"}'),
  ('LK-82','LK','{"en":"Monaragala","si":"මොණරාගල","ta":"மொனராகலை"}'),
  ('LK-91','LK','{"en":"Ratnapura","si":"රත්නපුර","ta":"இரத்தினபுரி"}'),
  ('LK-92','LK','{"en":"Kegalle","si":"කෑගල්ල","ta":"கேகாலை"}')
on conflict (code) do nothing;
