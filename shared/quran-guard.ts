// ============================================================================
// M-09: Zero Quranic Hallucination Guard
// Deterministic Arabic Quranic verse integrity verifier using a verified
// canonical Mushaf (Hafs 'an 'Asim) educational corpus.
// Detects bracketed quotes ﴿...﴾ and attributed quotes (قال تعالى: "...")
// and flags any altered, corrupted, or unverified verse before publishing.
// ============================================================================

export type VerifiedQuranVerse = {
  surahNumber: number;
  surahNameAr: string;
  ayahNumber: number;
  /** Canonical Mushaf Uthmani-style text with diacritics */
  textUthmani: string;
  /** Canonical Simple (Imla'i) text without diacritics for Saudi school content */
  textSimple: string;
  category:
    | "opening"
    | "knowledge"
    | "work_excellence"
    | "gratitude"
    | "ethics"
    | "perseverance"
    | "citizenship"
    | "competition";
};

/**
 * Verified canonical Mushaf (Hafs 'an 'Asim) corpus of the most frequently used
 * Quranic verses in Saudi schools (morning radio, lesson plans, reports,
 * certificates, national occasions, and student guidance).
 */
export const VERIFIED_QURAN_CORPUS: readonly VerifiedQuranVerse[] = [
  // Al-Fatihah (1)
  {
    surahNumber: 1,
    surahNameAr: "الفاتحة",
    ayahNumber: 1,
    textUthmani: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",
    textSimple: "بسم الله الرحمن الرحيم",
    category: "opening",
  },
  {
    surahNumber: 1,
    surahNameAr: "الفاتحة",
    ayahNumber: 2,
    textUthmani: "الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ",
    textSimple: "الحمد لله رب العالمين",
    category: "opening",
  },
  {
    surahNumber: 1,
    surahNameAr: "الفاتحة",
    ayahNumber: 5,
    textUthmani: "إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ",
    textSimple: "إياك نعبد وإياك نستعين",
    category: "opening",
  },
  {
    surahNumber: 1,
    surahNameAr: "الفاتحة",
    ayahNumber: 6,
    textUthmani: "اهْدِنَا الصِّرَاطَ الْمُسْتَقِيمَ",
    textSimple: "اهدنا الصراط المستقيم",
    category: "opening",
  },

  // Al-Baqarah (2)
  {
    surahNumber: 2,
    surahNameAr: "البقرة",
    ayahNumber: 269,
    textUthmani:
      "يُؤْتِي الْحِكْمَةَ مَن يَشَاءُ ۚ وَمَن يُؤْتَ الْحِكْمَةَ فَقَدْ أُوتِيَ خَيْرًا كَثِيرًا ۗ وَمَا يَذَّكَّرُ إِلَّا أُولُو الْأَلْبَابِ",
    textSimple:
      "يؤتي الحكمة من يشاء ومن يؤت الحكمة فقد أوتي خيرا كثيرا وما يذكر إلا أولو الألباب",
    category: "knowledge",
  },
  {
    surahNumber: 2,
    surahNameAr: "البقرة",
    ayahNumber: 286,
    textUthmani:
      "لَا يُكَلِّفُ اللَّهُ نَفْسًا إِلَّا وُسْعَهَا ۚ لَهَا مَا كَسَبَتْ وَعَلَيْهَا مَا اكْتَسَبَتْ ۗ رَبَّنَا لَا تُؤَاخِذْنَا إِن نَّسِينَا أَوْ أَخْطَأْنَا ۚ رَبَّنَا وَلَا تَحْمِلْ عَلَيْنَا إِصْرًا كَمَا حَمَلْتَهُ عَلَى الَّذِينَ مِن قَبْلِنَا ۚ رَبَّنَا وَلَا تُحَمِّلْنَا مَا لَا طَاقَةَ لَنَا بِهِ ۖ وَاعْفُ عَنَّا وَاغْفِرْ لَنَا وَارْحَمْنَا ۚ أَنتَ مَوْلَانَا فَانصُرْنَا عَلَى الْقَوْمِ الْكَافِرِينَ",
    textSimple:
      "لا يكلف الله نفسا إلا وسعها لها ما كسبت وعليها ما اكتسبت ربنا لا تؤاخذنا إن نسينا أو أخطأنا ربنا ولا تحمل علينا إصرا كما حملته على الذين من قبلنا ربنا ولا تحملنا ما لا طاقة لنا به واعف عنا واغفر لنا وارحمنا أنت مولانا فانصرنا على القوم الكافرين",
    category: "perseverance",
  },

  // Aal-Imran (3)
  {
    surahNumber: 3,
    surahNameAr: "آل عمران",
    ayahNumber: 190,
    textUthmani:
      "إِنَّ فِي خَلْقِ السَّمَاوَاتِ وَالْأَرْضِ وَاخْتِلَافِ اللَّيْلِ وَالنَّهَارِ لَآيَاتٍ لِّأُولِي الْأَلْبَابِ",
    textSimple:
      "إن في خلق السماوات والأرض واختلاف الليل والنهار لآيات لأولي الألباب",
    category: "knowledge",
  },

  // At-Tawbah (9)
  {
    surahNumber: 9,
    surahNameAr: "التوبة",
    ayahNumber: 105,
    textUthmani:
      "وَقُلِ اعْمَلُوا فَسَيَرَى اللَّهُ عَمَلَكُمْ وَرَسُولُهُ وَالْمُؤْمِنُونَ ۖ وَسَتُرَدُّونَ إِلَىٰ عَالِمِ الْغَيْبِ وَالشَّهَادَةِ فَيُنَبِّئُكُم بِمَا كُنتُمْ تَعْمَلُونَ",
    textSimple:
      "وقل اعملوا فسيرى الله عملكم ورسوله والمؤمنون وستردون إلى عالم الغيب والشهادة فينبئكم بما كنتم تعملون",
    category: "work_excellence",
  },

  // Ibrahim (14)
  {
    surahNumber: 14,
    surahNameAr: "إبراهيم",
    ayahNumber: 7,
    textUthmani:
      "وَإِذْ تَأَذَّنَ رَبُّكُمْ لَئِن شَكَرْتُمْ لَأَزِيدَنَّكُمْ ۖ وَلَئِن كَفَرْتُمْ إِنَّ عَذَابِي لَشَدِيدٌ",
    textSimple:
      "وإذ تأذن ربكم لئن شكرتم لأزيدنكم ولئن كفرتم إن عذابي لشديد",
    category: "gratitude",
  },
  {
    surahNumber: 14,
    surahNameAr: "إبراهيم",
    ayahNumber: 35,
    textUthmani:
      "وَإِذْ قَالَ إِبْرَاهِيمُ رَبِّ اجْعَلْ هَٰذَا الْبَلَدَ آمِنًا وَاجْنُبْنِي وَبَنِيَّ أَن نَّعْبُدَ الْأَصْنَامَ",
    textSimple:
      "وإذ قال إبراهيم رب اجعل هذا البلد آمنا واجنبني وبني أن نعبد الأصنام",
    category: "citizenship",
  },

  // An-Nahl (16)
  {
    surahNumber: 16,
    surahNameAr: "النحل",
    ayahNumber: 90,
    textUthmani:
      "إِنَّ اللَّهَ يَأْمُرُ بِالْعَدْلِ وَالْإِحْسَانِ وَإِيتَاءِ ذِي الْقُرْبَىٰ وَيَنْهَىٰ عَنِ الْفَحْشَاءِ وَالْمُنكَرِ وَالْبَغْيِ ۚ يَعِظُكُمْ لَعَلَّكُمْ تَذَكَّرُونَ",
    textSimple:
      "إن الله يأمر بالعدل والإحسان وإيتاء ذي القربى وينهى عن الفحشاء والمنكر والبغي يعظكم لعلكم تذكرون",
    category: "ethics",
  },
  {
    surahNumber: 16,
    surahNameAr: "النحل",
    ayahNumber: 125,
    textUthmani:
      "ادْعُ إِلَىٰ سَبِيلِ رَبِّكَ بِالْحِكْمَةِ وَالْمَوْعِظَةِ الْحَسَنَةِ ۖ وَجَادِلْهُم بِالَّتِي هِيَ أَحْسَنُ ۚ إِنَّ رَبَّكَ هُوَ أَعْلَمُ بِمَن ضَلَّ عَن سَبِيلِهِ ۖ وَهُوَ أَعْلَمُ بِالْمُهْتَدِينَ",
    textSimple:
      "ادع إلى سبيل ربك بالحكمة والموعظة الحسنة وجادلهم بالتي هي أحسن إن ربك هو أعلم بمن ضل عن سبيله وهو أعلم بالمهتدين",
    category: "ethics",
  },

  // Al-Isra (17)
  {
    surahNumber: 17,
    surahNameAr: "الإسراء",
    ayahNumber: 23,
    textUthmani:
      "وَقَضَىٰ رَبُّكَ أَلَّا تَعْبُدُوا إِلَّا إِيَّاهُ وَبِالْوَالِدَيْنِ إِحْسَانًا ۚ إِمَّا يَبْلُغَنَّ عِندَكَ الْكِبَرَ أَحَدُهُمَا أَوْ كِلَاهُمَا فَلَا تَقُل لَّهُمَا أُفٍّ وَلَا تَنْهَرْهُمَا وَقُل لَّهُمَا قَوْلًا كَرِيمًا",
    textSimple:
      "وقضى ربك ألا تعبدوا إلا إياه وبالوالدين إحسانا إما يبلغن عندك الكبر أحدهما أو كلاهما فلا تقل لهما أف ولا تنهرهما وقل لهما قولا كريما",
    category: "ethics",
  },
  {
    surahNumber: 17,
    surahNameAr: "الإسراء",
    ayahNumber: 85,
    textUthmani:
      "وَيَسْأَلُونَكَ عَنِ الرُّوحِ ۖ قُلِ الرُّوحُ مِنْ أَمْرِ رَبِّي وَمَا أُوتِيتُم مِّنَ الْعِلْمِ إِلَّا قَلِيلًا",
    textSimple:
      "ويسألونك عن الروح قل الروح من أمر ربي وما أوتيتم من العلم إلا قليلا",
    category: "knowledge",
  },

  // Al-Kahf (18)
  {
    surahNumber: 18,
    surahNameAr: "الكهف",
    ayahNumber: 30,
    textUthmani:
      "إِنَّ الَّذِينَ آمَنُوا وَعَمِلُوا الصَّالِحَاتِ إِنَّا لَا نُضِيعُ أَجْرَ مَنْ أَحْسَنَ عَمَلًا",
    textSimple:
      "إن الذين آمنوا وعملوا الصالحات إنا لا نضيع أجر من أحسن عملا",
    category: "work_excellence",
  },

  // Ta-Ha (20)
  {
    surahNumber: 20,
    surahNameAr: "طه",
    ayahNumber: 114,
    textUthmani:
      "فَتَعَالَى اللَّهُ الْمَلِكُ الْحَقُّ ۗ وَلَا تَعْجَلْ بِالْقُرْآنِ مِن قَبْلِ أَن يُقْضَىٰ إِلَيْكَ وَحْيُهُ ۖ وَقُل رَّبِّ زِدْنِي عِلْمًا",
    textSimple:
      "فتعالى الله الملك الحق ولا تعجل بالقرآن من قبل أن يقضى إليك وحيه وقل رب زدني علما",
    category: "knowledge",
  },

  // Al-Anbiya (21)
  {
    surahNumber: 21,
    surahNameAr: "الأنبياء",
    ayahNumber: 107,
    textUthmani: "وَمَا أَرْسَلْنَاكَ إِلَّا رَحْمَةً لِّلْعَالَمِينَ",
    textSimple: "وما أرسلناك إلا رحمة للعالمين",
    category: "ethics",
  },

  // Fatir (35)
  {
    surahNumber: 35,
    surahNameAr: "فاطر",
    ayahNumber: 28,
    textUthmani:
      "وَمِنَ النَّاسِ وَالدَّوَابِّ وَالْأَنْعَامِ مُخْتَلِفٌ أَلْوَانُهُ كَذَٰلِكَ ۗ إِنَّمَا يَخْشَى اللَّهَ مِنْ عِبَادِهِ الْعُلَمَاءُ ۗ إِنَّ اللَّهَ عَزِيزٌ غَفُورٌ",
    textSimple:
      "ومن الناس والدواب والأنعام مختلف ألوانه كذلك إنما يخشى الله من عباده العلماء إن الله عزيز غفور",
    category: "knowledge",
  },

  // Az-Zumar (39)
  {
    surahNumber: 39,
    surahNameAr: "الزمر",
    ayahNumber: 9,
    textUthmani:
      "أَمَّنْ هُوَ قَانِتٌ آنَاءَ اللَّيْلِ سَاجِدًا وَقَائِمًا يَحْذَرُ الْآخِرَةَ وَيَرْجُو رَحْمَةَ رَبِّهِ ۗ قُلْ هَلْ يَسْتَوِي الَّذِينَ يَعْلَمُونَ وَالَّذِينَ لَا يَعْلَمُونَ ۗ إِنَّمَا يَتَذَكَّرُ أُولُو الْأَلْبَابِ",
    textSimple:
      "أمن هو قانت آناء الليل ساجدا وقائما يحذر الآخرة ويرجو رحمة ربه قل هل يستوي الذين يعلمون والذين لا يعلمون إنما يتذكر أولو الألباب",
    category: "knowledge",
  },

  // Al-Hujurat (49)
  {
    surahNumber: 49,
    surahNameAr: "الحجرات",
    ayahNumber: 10,
    textUthmani:
      "إِنَّمَا الْمُؤْمِنُونَ إِخْوَةٌ فَأَصْلِحُوا بَيْنَ أَخَوَيْكُمْ ۚ وَاتَّقُوا اللَّهَ لَعَلَّكُمْ تُرْحَمُونَ",
    textSimple:
      "إنما المؤمنون إخوة فأصلحوا بين أخويكم واتقوا الله لعلكم ترحمون",
    category: "ethics",
  },
  {
    surahNumber: 49,
    surahNameAr: "الحجرات",
    ayahNumber: 13,
    textUthmani:
      "يَا أَيُّهَا النَّاسُ إِنَّا خَلَقْنَاكُم مِّن ذَكَرٍ وَأُنثَىٰ وَجَعَلْنَاكُمْ شُعُوبًا وَقَبَائِلَ لِتَعَارَفُوا ۚ إِنَّ أَكْرَمَكُمْ عِندَ اللَّهِ أَتْقَاكُمْ ۚ إِنَّ اللَّهَ عَلِيمٌ خَبِيرٌ",
    textSimple:
      "يا أيها الناس إنا خلقناكم من ذكر وأنثى وجعلناكم شعوبا وقبائل لتعارفوا إن أكرمكم عند الله أتقاكم إن الله عليم خبير",
    category: "ethics",
  },

  // An-Najm (53)
  {
    surahNumber: 53,
    surahNameAr: "النجم",
    ayahNumber: 39,
    textUthmani: "وَأَن لَّيْسَ لِلْإِنسَانِ إِلَّا مَا سَعَىٰ",
    textSimple: "وأن ليس للإنسان إلا ما سعى",
    category: "work_excellence",
  },
  {
    surahNumber: 53,
    surahNameAr: "النجم",
    ayahNumber: 40,
    textUthmani: "وَأَنَّ سَعْيَهُ سَوْفَ يُرَىٰ",
    textSimple: "وأن سعيه سوف يرى",
    category: "work_excellence",
  },

  // Ar-Rahman (55)
  {
    surahNumber: 55,
    surahNameAr: "الرحمن",
    ayahNumber: 60,
    textUthmani: "هَلْ جَزَاءُ الْإِحْسَانِ إِلَّا الْإِحْسَانُ",
    textSimple: "هل جزاء الإحسان إلا الإحسان",
    category: "gratitude",
  },

  // Al-Mujadila (58)
  {
    surahNumber: 58,
    surahNameAr: "المجادلة",
    ayahNumber: 11,
    textUthmani:
      "يَا أَيُّهَا الَّذِينَ آمَنُوا إِذَا قِيلَ لَكُمْ تَفَسَّحُوا فِي الْمَجَالِسِ فَافْسَحُوا يَفْسَحِ اللَّهُ لَكُمْ ۖ وَإِذَا قِيلَ انشُزُوا فَانشُزُوا يَرْفَعِ اللَّهُ الَّذِينَ آمَنُوا مِنكُمْ وَالَّذِينَ أُوتُوا الْعِلْمَ دَرَجَاتٍ ۚ وَاللَّهُ بِمَا تَعْمَلُونَ خَبِيرٌ",
    textSimple:
      "يا أيها الذين آمنوا إذا قيل لكم تفسحوا في المجالس فافسحوا يفسح الله لكم وإذا قيل انشزوا فانشزوا يرفع الله الذين آمنوا منكم والذين أوتوا العلم درجات والله بما تعملون خبير",
    category: "knowledge",
  },

  // As-Saff (61)
  {
    surahNumber: 61,
    surahNameAr: "الصف",
    ayahNumber: 2,
    textUthmani: "يَا أَيُّهَا الَّذِينَ آمَنُوا لِمَ تَقُولُونَ مَا لَا تَفْعَلُونَ",
    textSimple: "يا أيها الذين آمنوا لم تقولون ما لا تفعلون",
    category: "ethics",
  },
  {
    surahNumber: 61,
    surahNameAr: "الصف",
    ayahNumber: 3,
    textUthmani: "كَبُرَ مَقْتًا عِندَ اللَّهِ أَن تَقُولُوا مَا لَا تَفْعَلُونَ",
    textSimple: "كبر مقتا عند الله أن تقولوا ما لا تفعلون",
    category: "ethics",
  },

  // Al-Qalam (68)
  {
    surahNumber: 68,
    surahNameAr: "القلم",
    ayahNumber: 1,
    textUthmani: "ن ۚ وَالْقَلَمِ وَمَا يَسْطُرُونَ",
    textSimple: "ن والقلم وما يسطرون",
    category: "knowledge",
  },
  {
    surahNumber: 68,
    surahNameAr: "القلم",
    ayahNumber: 4,
    textUthmani: "وَإِنَّكَ لَعَلَىٰ خُلُقٍ عَظِيمٍ",
    textSimple: "وإنك لعلى خلق عظيم",
    category: "ethics",
  },

  // Al-Mutaffifin (83)
  {
    surahNumber: 83,
    surahNameAr: "المطففين",
    ayahNumber: 26,
    textUthmani: "خِتَامُهُ مِسْكٌ ۚ وَفِي ذَٰلِكَ فَلْيَتَنَافَسِ الْمُتَنَافِسُونَ",
    textSimple: "ختامه مسك وفي ذلك فليتنافس المتنافسون",
    category: "competition",
  },

  // Ash-Sharh (94)
  {
    surahNumber: 94,
    surahNameAr: "الشرح",
    ayahNumber: 5,
    textUthmani: "فَإِنَّ مَعَ الْعُسْرِ يُسْرًا",
    textSimple: "فإن مع العسر يسرا",
    category: "perseverance",
  },
  {
    surahNumber: 94,
    surahNameAr: "الشرح",
    ayahNumber: 6,
    textUthmani: "إِنَّ مَعَ الْعُسْرِ يُسْرًا",
    textSimple: "إن مع العسر يسرا",
    category: "perseverance",
  },

  // At-Tin (95)
  {
    surahNumber: 95,
    surahNameAr: "التين",
    ayahNumber: 4,
    textUthmani: "لَقَدْ خَلَقْنَا الْإِنسَانَ فِي أَحْسَنِ تَقْوِيمٍ",
    textSimple: "لقد خلقنا الإنسان في أحسن تقويم",
    category: "knowledge",
  },

  // Al-Alaq (96:1-5)
  {
    surahNumber: 96,
    surahNameAr: "العلق",
    ayahNumber: 1,
    textUthmani: "اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ",
    textSimple: "اقرأ باسم ربك الذي خلق",
    category: "knowledge",
  },
  {
    surahNumber: 96,
    surahNameAr: "العلق",
    ayahNumber: 2,
    textUthmani: "خَلَقَ الْإِنسَانَ مِنْ عَلَقٍ",
    textSimple: "خلق الإنسان من علق",
    category: "knowledge",
  },
  {
    surahNumber: 96,
    surahNameAr: "العلق",
    ayahNumber: 3,
    textUthmani: "اقْرَأْ وَرَبُّكَ الْأَكْرَمُ",
    textSimple: "اقرأ وربك الأكرم",
    category: "knowledge",
  },
  {
    surahNumber: 96,
    surahNameAr: "العلق",
    ayahNumber: 4,
    textUthmani: "الَّذِي عَلَّمَ بِالْقَلَمِ",
    textSimple: "الذي علم بالقلم",
    category: "knowledge",
  },
  {
    surahNumber: 96,
    surahNameAr: "العلق",
    ayahNumber: 5,
    textUthmani: "عَلَّمَ الْإِنسَانَ مَا لَمْ يَعْلَمْ",
    textSimple: "علم الإنسان ما لم يعلم",
    category: "knowledge",
  },

  // Al-Asr (103:1-3)
  {
    surahNumber: 103,
    surahNameAr: "العصر",
    ayahNumber: 1,
    textUthmani: "وَالْعَصْرِ",
    textSimple: "والعصر",
    category: "perseverance",
  },
  {
    surahNumber: 103,
    surahNameAr: "العصر",
    ayahNumber: 2,
    textUthmani: "إِنَّ الْإِنسَانَ لَفِي خُسْرٍ",
    textSimple: "إن الإنسان لفي خسر",
    category: "perseverance",
  },
  {
    surahNumber: 103,
    surahNameAr: "العصر",
    ayahNumber: 3,
    textUthmani:
      "إِلَّا الَّذِينَ آمَنُوا وَعَمِلُوا الصَّالِحَاتِ وَتَوَاصَوْا بِالْحَقِّ وَتَوَاصَوْا بِالصَّبْرِ",
    textSimple: "إلا الذين آمنوا وعملوا الصالحات وتواصوا بالحق وتواصوا بالصبر",
    category: "perseverance",
  },

  // Al-Ikhlas (112:1-4)
  {
    surahNumber: 112,
    surahNameAr: "الإخلاص",
    ayahNumber: 1,
    textUthmani: "قُلْ هُوَ اللَّهُ أَحَدٌ",
    textSimple: "قل هو الله أحد",
    category: "opening",
  },
  {
    surahNumber: 112,
    surahNameAr: "الإخلاص",
    ayahNumber: 2,
    textUthmani: "اللَّهُ الصَّمَدُ",
    textSimple: "الله الصمد",
    category: "opening",
  },
  {
    surahNumber: 112,
    surahNameAr: "الإخلاص",
    ayahNumber: 3,
    textUthmani: "لَمْ يَلِدْ وَلَمْ يُولَدْ",
    textSimple: "لم يلد ولم يولد",
    category: "opening",
  },
  {
    surahNumber: 112,
    surahNameAr: "الإخلاص",
    ayahNumber: 4,
    textUthmani: "وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ",
    textSimple: "ولم يكن له كفوا أحد",
    category: "opening",
  },
];

export class QuranGuardValidationError extends Error {
  readonly code = "QURAN_QUOTE_UNVERIFIED" as const;
  readonly validation: QuranValidationResult;

  constructor(validation: QuranValidationResult) {
    super(
      validation.blockingMessageAr ??
        "تم رصد اقتباس قرآني غير مطابق للنص الموثّق؛ يُرجى مراجعة الآية من المصحف الرسمي.",
    );
    this.name = "QuranGuardValidationError";
    this.validation = validation;
  }
}

export type QuranQuotePattern = "ornate_brackets" | "attributed_quote";

export type ExtractedQuranQuote = {
  quote: string;
  startIndex: number;
  endIndex: number;
  sourcePattern: QuranQuotePattern;
};

export type QuranQuoteStatus =
  | "verified_exact"
  | "verified_range"
  | "verified_excerpt"
  | "misquoted"
  | "unverified";

export type QuranQuoteFinding = {
  quote: string;
  sourcePattern: QuranQuotePattern;
  status: QuranQuoteStatus;
  valid: boolean;
  surahNumber?: number;
  surahNameAr?: string;
  ayahNumber?: number;
  ayahEndNumber?: number;
  canonicalText?: string;
  suggestion?: {
    surahNumber: number;
    surahNameAr: string;
    ayahNumber: number;
    canonicalText: string;
    similarity: number;
  };
  messageAr: string;
};

export type QuranValidationResult = {
  ok: boolean;
  hasQuranQuotes: boolean;
  totalQuotes: number;
  verifiedCount: number;
  flaggedCount: number;
  findings: QuranQuoteFinding[];
  flaggedFindings: QuranQuoteFinding[];
  blockingMessageAr: string | null;
};

const QURAN_DIACRITICS_AND_MARKS_RE =
  /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u00AD\u034F\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const NON_LETTER_SEPARATORS_RE = /[0-9٠-٩.,،؛:!؟?…\-—–_()[\]{}«»"'*۞۝﴿﴾]+/g;

/**
 * Normalizes Quranic Arabic text for deterministic letter-faithful comparison:
 * strips tashkeel, pause marks, tatweel, dagger alif, punctuation, and unifies
 * alif hamza forms (`أإآٱ -> ا`) while strictly preserving every consonant letter.
 */
export function normalizeQuranForMatching(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(QURAN_DIACRITICS_AND_MARKS_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(NON_LETTER_SEPARATORS_RE, " ")
    .replace(/(?:^|\s)ياايها(?=\s|$)/g, " يا ايها")
    .replace(/\s+/g, " ")
    .trim();
}

type IndexedVerse = {
  verse: VerifiedQuranVerse;
  normUthmani: string;
  normSimple: string;
  wordsSimple: string[];
};

const INDEXED_CORPUS: readonly IndexedVerse[] = VERIFIED_QURAN_CORPUS.map(verse => {
  const normUthmani = normalizeQuranForMatching(verse.textUthmani);
  const normSimple = normalizeQuranForMatching(verse.textSimple);
  return {
    verse,
    normUthmani,
    normSimple,
    wordsSimple: normSimple.split(" ").filter(Boolean),
  };
});

/**
 * Looks up a verified verse from the bundled Mushaf corpus by Surah & Ayah number.
 */
export function lookupVerifiedQuranVerse(
  surahNumber: number,
  ayahNumber: number,
): VerifiedQuranVerse | null {
  return (
    VERIFIED_QURAN_CORPUS.find(
      v => v.surahNumber === surahNumber && v.ayahNumber === ayahNumber,
    ) ?? null
  );
}

/**
 * Extracts bracketed Quranic quotes (`﴿...﴾` / `﴾...﴿`) and explicitly attributed
 * Quranic quotes (`قال تعالى: "..."`, `قال الله تعالى: «...»`, `قوله تعالى: "..."`, etc.).
 */
export function extractQuranQuotesFromText(text: string): ExtractedQuranQuote[] {
  if (!text || !text.trim()) return [];

  const found: ExtractedQuranQuote[] = [];
  const coveredSpans: Array<{ start: number; end: number }> = [];

  const overlapsExisting = (start: number, end: number) =>
    coveredSpans.some(s => start < s.end && end > s.start);

  // 1. Ornate Quranic brackets ﴿...﴾ (and reversed ﴾...﴿ occasionally entered in RTL editors)
  const ornateRe = /(?:﴿([^﴿﴾]+)﴾|﴾([^﴿﴾]+)﴿)/g;
  let match: RegExpExecArray | null;
  while ((match = ornateRe.exec(text)) !== null) {
    const quote = (match[1] ?? match[2] ?? "").trim();
    if (!quote) continue;
    const start = match.index;
    const end = match.index + match[0].length;
    coveredSpans.push({ start, end });
    found.push({
      quote,
      startIndex: start,
      endIndex: end,
      sourcePattern: "ornate_brackets",
    });
  }

  // 2. Explicit Quranic attribution followed by quoted text (straight/curly quotes, guillemets, parens)
  const attributedRe =
    /(?:قال\s+(?:الله\s+)?(?:تعالى|عز\s*وجل|سبحانه(?:\s+وتعالى)?)|(?:و?ل?قوله|وقول\s+الله)\s+تعالى)\s*[:：]?\s*(?:"([^"\n]+)"|«([^«»\n]+)»|“([^“”\n]+)”|'([^'\n]+)'|\(([^()\n]+)\))/g;

  while ((match = attributedRe.exec(text)) !== null) {
    const rawInner = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "").trim();
    if (!rawInner) continue;
    const start = match.index;
    const end = match.index + match[0].length;
    if (overlapsExisting(start, end)) continue;
    coveredSpans.push({ start, end });
    found.push({
      quote: rawInner,
      startIndex: start,
      endIndex: end,
      sourcePattern: "attributed_quote",
    });
  }

  return found.sort((a, b) => a.startIndex - b.startIndex);
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

function computeBestCorpusSimilarity(
  normQuote: string,
): { entry: IndexedVerse; similarity: number } | null {
  if (!normQuote) return null;
  const qWords = normQuote.split(" ").filter(Boolean);
  let best: { entry: IndexedVerse; similarity: number } | null = null;

  for (const entry of INDEXED_CORPUS) {
    const candidates = [entry.normSimple];
    // Also evaluate sliding word windows of matching length for excerpt misquotes
    if (qWords.length >= 2 && entry.wordsSimple.length > qWords.length) {
      for (let i = 0; i <= entry.wordsSimple.length - qWords.length; i += 1) {
        candidates.push(entry.wordsSimple.slice(i, i + qWords.length).join(" "));
      }
    }

    for (const candidate of candidates) {
      const maxLen = Math.max(normQuote.length, candidate.length);
      if (maxLen === 0) continue;
      const dist = levenshteinDistance(normQuote, candidate);
      const sim = 1 - dist / maxLen;
      if (!best || sim > best.similarity) {
        best = { entry, similarity: Math.round(sim * 1000) / 1000 };
      }
    }
  }

  return best;
}

function matchConsecutiveAyahRange(
  normQuote: string,
): { start: VerifiedQuranVerse; end: VerifiedQuranVerse } | null {
  for (let i = 0; i < INDEXED_CORPUS.length; i += 1) {
    const first = INDEXED_CORPUS[i]!;
    let combinedSimple = first.normSimple;
    let combinedUthmani = first.normUthmani;

    for (let j = i + 1; j < INDEXED_CORPUS.length; j += 1) {
      const next = INDEXED_CORPUS[j]!;
      const prev = INDEXED_CORPUS[j - 1]!;
      if (
        next.verse.surahNumber !== first.verse.surahNumber ||
        next.verse.ayahNumber !== prev.verse.ayahNumber + 1
      ) {
        break;
      }
      combinedSimple = `${combinedSimple} ${next.normSimple}`;
      combinedUthmani = `${combinedUthmani} ${next.normUthmani}`;
      if (normQuote === combinedSimple || normQuote === combinedUthmani) {
        return { start: first.verse, end: next.verse };
      }
    }
  }
  return null;
}

function verifySingleQuranQuote(extracted: ExtractedQuranQuote): QuranQuoteFinding {
  const normQuote = normalizeQuranForMatching(extracted.quote);
  if (!normQuote) {
    return {
      quote: extracted.quote,
      sourcePattern: extracted.sourcePattern,
      status: "unverified",
      valid: false,
      messageAr: "اقتباس قرآني فارغ أو غير صالح — يرجى التحقق من نص الآية.",
    };
  }

  // 1. Exact full ayah match (Uthmani or Simple)
  for (const entry of INDEXED_CORPUS) {
    if (normQuote === entry.normSimple || normQuote === entry.normUthmani) {
      return {
        quote: extracted.quote,
        sourcePattern: extracted.sourcePattern,
        status: "verified_exact",
        valid: true,
        surahNumber: entry.verse.surahNumber,
        surahNameAr: entry.verse.surahNameAr,
        ayahNumber: entry.verse.ayahNumber,
        canonicalText: entry.verse.textUthmani,
        messageAr: `آية موثّقة مطابقة للمصحف — سورة ${entry.verse.surahNameAr} (آية ${entry.verse.ayahNumber}).`,
      };
    }
  }

  // 2. Exact consecutive ayah range match (e.g., Al-Alaq 1-5 or Ash-Sharh 5-6)
  const rangeMatch = matchConsecutiveAyahRange(normQuote);
  if (rangeMatch) {
    return {
      quote: extracted.quote,
      sourcePattern: extracted.sourcePattern,
      status: "verified_range",
      valid: true,
      surahNumber: rangeMatch.start.surahNumber,
      surahNameAr: rangeMatch.start.surahNameAr,
      ayahNumber: rangeMatch.start.ayahNumber,
      ayahEndNumber: rangeMatch.end.ayahNumber,
      canonicalText: VERIFIED_QURAN_CORPUS.filter(
        v =>
          v.surahNumber === rangeMatch.start.surahNumber &&
          v.ayahNumber >= rangeMatch.start.ayahNumber &&
          v.ayahNumber <= rangeMatch.end.ayahNumber,
      )
        .map(v => v.textUthmani)
        .join(" ۝ "),
      messageAr: `آيات موثّقة مطابقة للمصحف — سورة ${rangeMatch.start.surahNameAr} (الآيات ${rangeMatch.start.ayahNumber}–${rangeMatch.end.ayahNumber}).`,
    };
  }

  // 3. Exact contiguous verbatim excerpt (>= 2 words, exact word boundary match inside a verified ayah)
  const quoteWords = normQuote.split(" ").filter(Boolean);
  if (quoteWords.length >= 2) {
    const paddedQuote = ` ${normQuote} `;
    for (const entry of INDEXED_CORPUS) {
      const paddedSimple = ` ${entry.normSimple} `;
      const paddedUthmani = ` ${entry.normUthmani} `;
      if (paddedSimple.includes(paddedQuote) || paddedUthmani.includes(paddedQuote)) {
        return {
          quote: extracted.quote,
          sourcePattern: extracted.sourcePattern,
          status: "verified_excerpt",
          valid: true,
          surahNumber: entry.verse.surahNumber,
          surahNameAr: entry.verse.surahNameAr,
          ayahNumber: entry.verse.ayahNumber,
          canonicalText: entry.verse.textUthmani,
          messageAr: `مقطع آية موثّق مطابق للمصحف — من سورة ${entry.verse.surahNameAr} (آية ${entry.verse.ayahNumber}).`,
        };
      }
    }
  }

  // 4. Not verified — check if it is a near-match misquote/corruption of a known verse
  const closest = computeBestCorpusSimilarity(normQuote);
  if (closest && closest.similarity >= 0.55) {
    const v = closest.entry.verse;
    return {
      quote: extracted.quote,
      sourcePattern: extracted.sourcePattern,
      status: "misquoted",
      valid: false,
      suggestion: {
        surahNumber: v.surahNumber,
        surahNameAr: v.surahNameAr,
        ayahNumber: v.ayahNumber,
        canonicalText: v.textUthmani,
        similarity: closest.similarity,
      },
      messageAr: `تحذير تحريف آية قرآنية: النص المقتبس لا يطابق المصحف الشريف. أقرب آية موثّقة هي سورة ${v.surahNameAr} (${v.ayahNumber}): ﴿${v.textUthmani}﴾.`,
    };
  }

  return {
    quote: extracted.quote,
    sourcePattern: extracted.sourcePattern,
    status: "unverified",
    valid: false,
    messageAr: `اقتباس قرآني غير موثّق في قاعدة المصحف المضمّنة: «${extracted.quote}» — يرجى التحقق منه من المصحف الرسمي قبل النشر.`,
  };
}

/**
 * Validates all Quranic quotes detected in arbitrary Arabic school text
 * (morning radio scripts, lesson plans, reports, certificates, AI drafts).
 */
export function validateQuranQuotesInText(text: string): QuranValidationResult {
  const extracted = extractQuranQuotesFromText(text);
  if (extracted.length === 0) {
    return {
      ok: true,
      hasQuranQuotes: false,
      totalQuotes: 0,
      verifiedCount: 0,
      flaggedCount: 0,
      findings: [],
      flaggedFindings: [],
      blockingMessageAr: null,
    };
  }

  const findings = extracted.map(verifySingleQuranQuote);
  const flaggedFindings = findings.filter(f => !f.valid);
  const verifiedCount = findings.length - flaggedFindings.length;
  const ok = flaggedFindings.length === 0;

  return {
    ok,
    hasQuranQuotes: true,
    totalQuotes: findings.length,
    verifiedCount,
    flaggedCount: flaggedFindings.length,
    findings,
    flaggedFindings,
    blockingMessageAr: ok
      ? null
      : flaggedFindings[0]!.messageAr,
  };
}

/**
 * Throws `QuranGuardValidationError` if any Quranic quote in `text` is corrupted or unverified.
 */
export function assertValidQuranQuotesInText(text: string): QuranValidationResult {
  const result = validateQuranQuotesInText(text);
  if (!result.ok) {
    throw new QuranGuardValidationError(result);
  }
  return result;
}
