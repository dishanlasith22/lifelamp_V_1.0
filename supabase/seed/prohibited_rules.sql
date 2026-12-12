-- Prohibited items keyword rules (Section 11.2) in English, Sinhala and Tamil.
-- pattern = case-insensitive keyword (matched on word boundaries for Latin script, substring otherwise).
-- action 'reject' blocks the post; 'review' sends it to the admin queue.
-- Seed only when empty so admin edits are never overwritten.
insert into prohibited_rules (category, pattern, language, action)
select * from (values
  -- 1 weapons
  ('weapons','gun','en','reject'),('weapons','pistol','en','reject'),('weapons','rifle','en','reject'),
  ('weapons','airgun','en','reject'),('weapons','air gun','en','reject'),('weapons','pellet gun','en','reject'),
  ('weapons','ammunition','en','reject'),('weapons','bullets','en','reject'),('weapons','explosive','en','reject'),
  ('weapons','fireworks','en','reject'),('weapons','firecracker','en','reject'),('weapons','switchblade','en','reject'),
  ('weapons','machete','en','review'),('weapons','sword','en','reject'),('weapons','taser','en','reject'),
  ('weapons','stun gun','en','reject'),('weapons','pepper spray','en','reject'),('weapons','brass knuckles','en','reject'),
  ('weapons','crossbow','en','reject'),('weapons','knife','en','review'),
  ('weapons','තුවක්කු','si','reject'),('weapons','පිස්තෝල','si','reject'),('weapons','උණ්ඩ','si','reject'),
  ('weapons','රතිඤ්ඤා','si','reject'),('weapons','පුපුරණ','si','reject'),('weapons','කඩුව','si','reject'),
  ('weapons','துப்பாக்கி','ta','reject'),('weapons','தோட்டா','ta','reject'),('weapons','பட்டாசு','ta','reject'),
  ('weapons','வெடிபொருள்','ta','reject'),('weapons','வாள்','ta','reject'),
  -- 2 drugs
  ('drugs','cannabis','en','reject'),('drugs','ganja','en','reject'),('drugs','weed','en','review'),
  ('drugs','marijuana','en','reject'),('drugs','cocaine','en','reject'),('drugs','heroin','en','reject'),
  ('drugs','meth','en','reject'),('drugs','ice drug','en','reject'),('drugs','kratom','en','reject'),
  ('drugs','bong','en','reject'),('drugs','grow kit','en','review'),
  ('drugs','ගංජා','si','reject'),('drugs','කුඩු','si','reject'),('drugs','මත්ද්‍රව්‍ය','si','reject'),('drugs','අයිස්','si','review'),
  ('drugs','கஞ்சா','ta','reject'),('drugs','போதைப்பொருள்','ta','reject'),('drugs','ஹெரோயின்','ta','reject'),
  -- 3 medicines
  ('medicines','medicine','en','reject'),('medicines','tablets','en','reject'),('medicines','pills','en','reject'),
  ('medicines','antibiotic','en','reject'),('medicines','syringe','en','reject'),('medicines','injection','en','reject'),
  ('medicines','steroid','en','reject'),('medicines','prescription','en','reject'),('medicines','contact lenses','en','reject'),
  ('medicines','breast milk','en','reject'),('medicines','supplement','en','review'),
  ('medicines','බෙහෙත්','si','reject'),('medicines','ඖෂධ','si','reject'),('medicines','පෙති','si','reject'),
  ('medicines','மருந்து','ta','reject'),('medicines','மாத்திரை','ta','reject'),('medicines','ஊசி','ta','review'),
  -- 4 alcohol & tobacco
  ('alcohol_tobacco','alcohol','en','reject'),('alcohol_tobacco','arrack','en','reject'),('alcohol_tobacco','beer','en','reject'),
  ('alcohol_tobacco','whisky','en','reject'),('alcohol_tobacco','wine','en','reject'),('alcohol_tobacco','kasippu','en','reject'),
  ('alcohol_tobacco','cigarette','en','reject'),('alcohol_tobacco','beedi','en','reject'),('alcohol_tobacco','cigar','en','reject'),
  ('alcohol_tobacco','vape','en','reject'),('alcohol_tobacco','e-cigarette','en','reject'),('alcohol_tobacco','hookah','en','reject'),
  ('alcohol_tobacco','අරක්කු','si','reject'),('alcohol_tobacco','කසිප්පු','si','reject'),('alcohol_tobacco','බියර්','si','reject'),
  ('alcohol_tobacco','සිගරට්','si','reject'),('alcohol_tobacco','බීඩි','si','reject'),
  ('alcohol_tobacco','சாராயம்','ta','reject'),('alcohol_tobacco','மதுபானம்','ta','reject'),('alcohol_tobacco','சிகரெட்','ta','reject'),
  ('alcohol_tobacco','பீடி','ta','reject'),
  -- 5 adult
  ('adult','porn','en','reject'),('adult','sex toy','en','reject'),('adult','escort','en','reject'),
  ('adult','adult service','en','reject'),('adult','nude','en','reject'),
  ('adult','ලිංගික','si','reject'),('adult','பாலியல்','ta','reject'),
  -- 6 live animals
  ('live_animals','puppy','en','reject'),('live_animals','kitten','en','reject'),('live_animals','live bird','en','reject'),
  ('live_animals','parrot','en','reject'),('live_animals','ivory','en','reject'),('live_animals','animal skin','en','reject'),
  ('live_animals','livestock','en','reject'),('live_animals','pet for','en','review'),
  ('live_animals','පැටියා','si','review'),('live_animals','ඇත් දළ','si','reject'),
  ('live_animals','நாய்க்குட்டி','ta','reject'),('live_animals','தந்தம்','ta','reject'),
  -- 7 counterfeit
  ('counterfeit','replica','en','reject'),('counterfeit','fake brand','en','reject'),('counterfeit','pirated','en','reject'),
  ('counterfeit','cracked','en','review'),('counterfeit','fake certificate','en','reject'),('counterfeit','fake degree','en','reject'),
  ('counterfeit','ව්‍යාජ','si','reject'),('counterfeit','போலி','ta','reject'),
  -- 8 stolen
  ('stolen','no questions asked','en','reject'),('stolen','icloud locked','en','reject'),('stolen','serial removed','en','reject'),
  ('stolen','found phone','en','review'),
  ('stolen','සොරකම්','si','reject'),('stolen','திருட்டு','ta','reject'),
  -- 9 financial & crypto
  ('financial','gift card','en','reject'),('financial','voucher','en','review'),('financial','lottery','en','reject'),
  ('financial','currency exchange','en','reject'),('financial','sell pi','en','reject'),('financial','buy pi','en','reject'),
  ('financial','send pi first','en','reject'),('financial','passphrase','en','reject'),('financial','seed phrase','en','reject'),
  ('financial','investment','en','review'),('financial','loan','en','reject'),('financial','pyramid','en','reject'),
  ('financial','ණය','si','reject'),('financial','ලොතරැයි','si','reject'),
  ('financial','கடன்','ta','reject'),('financial','லாட்டரி','ta','reject'),
  -- 10 identity documents
  ('identity_documents','passport','en','reject'),('identity_documents','id card','en','reject'),
  ('identity_documents','nic','en','reject'),('identity_documents','driving licence','en','reject'),
  ('identity_documents','driving license','en','reject'),('identity_documents','birth certificate','en','reject'),
  ('identity_documents','sim card','en','reject'),('identity_documents','bank card','en','reject'),
  ('identity_documents','cheque book','en','reject'),('identity_documents','exam paper','en','reject'),
  ('identity_documents','account login','en','reject'),
  ('identity_documents','ජාතික හැඳුනුම්පත','si','reject'),('identity_documents','ගමන් බලපත්‍ර','si','reject'),
  ('identity_documents','அடையாள அட்டை','ta','reject'),('identity_documents','கடவுச்சீட்டு','ta','reject'),
  -- 11 hazardous
  ('hazardous','gas cylinder','en','reject'),('hazardous','lpg','en','reject'),('hazardous','petrol','en','reject'),
  ('hazardous','kerosene','en','reject'),('hazardous','diesel','en','reject'),('hazardous','pesticide','en','reject'),
  ('hazardous','herbicide','en','reject'),('hazardous','acid','en','reject'),('hazardous','asbestos','en','reject'),
  ('hazardous','mercury','en','reject'),('hazardous','swollen battery','en','reject'),
  ('hazardous','ගෑස් සිලින්ඩර','si','reject'),('hazardous','පෙට්‍රල්','si','reject'),('hazardous','භූමිතෙල්','si','reject'),
  ('hazardous','කෘමිනාශක','si','reject'),
  ('hazardous','எரிவாயு சிலிண்டர்','ta','reject'),('hazardous','பெட்ரோல்','ta','reject'),('hazardous','மண்ணெண்ணெய்','ta','reject'),
  ('hazardous','பூச்சிக்கொல்லி','ta','reject'),
  -- 12 recalled / unsafe
  ('unsafe_products','recalled','en','reject'),('unsafe_products','damaged helmet','en','reject'),
  ('unsafe_products','damaged car seat','en','reject'),('unsafe_products','exposed wiring','en','reject'),
  ('unsafe_products','car seat','en','review'),('unsafe_products','crib','en','review'),
  -- 13 food
  ('food','homemade food','en','reject'),('food','leftover','en','reject'),('food','baby formula','en','review'),
  ('food','food','en','review'),
  ('food','කෑම','si','review'),('food','உணவு','ta','review'),
  -- 14 risky services
  ('risky_services','babysitting','en','reject'),('risky_services','childcare','en','reject'),
  ('risky_services','tutoring kids','en','reject'),('risky_services','tattoo','en','reject'),
  ('risky_services','botox','en','reject'),('risky_services','visa agent','en','reject'),
  ('risky_services','job agent','en','reject'),('risky_services','processing fee','en','reject'),
  ('risky_services','hacking','en','reject'),('risky_services','exam answers','en','reject'),
  ('risky_services','essay writing','en','reject'),('risky_services','debt collection','en','reject'),
  ('risky_services','ළමුන් බලාගැනීම','si','reject'),('risky_services','குழந்தை பராமரிப்பு','ta','reject'),
  -- 15 hate & extremism
  ('hate_extremism','swastika','en','reject'),('hate_extremism','extremist','en','reject'),('hate_extremism','terrorist','en','reject'),
  -- 16 surveillance
  ('surveillance','hidden camera','en','reject'),('surveillance','spy camera','en','reject'),('surveillance','spyware','en','reject'),
  ('surveillance','gps tracker','en','reject'),('surveillance','sim swap','en','reject'),
  -- 17 restricted property
  ('restricted_property','police uniform','en','reject'),('restricted_property','military uniform','en','reject'),
  ('restricted_property','army uniform','en','reject'),('restricted_property','badge','en','review'),
  ('restricted_property','antique','en','review'),('restricted_property','artefact','en','review'),
  ('restricted_property','පොලිස් නිල ඇඳුම','si','reject'),('restricted_property','பொலிஸ் சீருடை','ta','reject'),
  -- 18 data-bearing electronics (review unless factory reset stated; checked in moderationService)
  ('data_electronics','laptop','en','review'),('data_electronics','phone','en','review'),('data_electronics','tablet','en','review')
) as v(category, pattern, language, action)
where not exists (select 1 from prohibited_rules);
