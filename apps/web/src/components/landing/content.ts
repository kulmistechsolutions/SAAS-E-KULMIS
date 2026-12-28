import type { Lang } from "@/lib/i18n/config";

/**
 * The words of the public front page, in every language it is offered in.
 *
 * Kept here rather than in the app's dictionaries: those are downloaded by
 * every school on every visit, and nobody but a visitor to the bare domain
 * ever reads this page.
 */
type Text = readonly [title: string, text: string];

export interface ServiceText {
  name: string;
  points: readonly Text[];
}

export interface LandingContent {
  nav: { day: string; services: string; start: string; contact: string; login: string; menu: string };
  heroTitle: string;
  heroText: string;
  whatsapp: string;
  seeServices: string;
  schools: string;
  dayTitle: string;
  dayText: string;
  /** In the order of the clock: 07:30, 08:15, 10:00, 15:00, 19:30. */
  day: readonly [Text, Text, Text, Text, Text];
  smsFrom: string;
  sms: readonly string[];
  servicesTitle: string;
  /** In the order of SERVICE_SHOTS in landing-page.tsx. */
  services: readonly ServiceText[];
  papersTitle: string;
  papersText: string;
  papers: readonly Text[];
  addressTitle: string;
  addressText: string;
  addressExample: string;
  addressLabel: string;
  addressGo: string;
  addressHint: string;
  addressEmpty: string;
  addressChecking: string;
  /** {address} is the full address that was typed. */
  addressUnknown: string;
  safety: readonly Text[];
  startTitle: string;
  steps: readonly Text[];
  faqTitle: string;
  faq: readonly Text[];
  contactTitle: string;
  contactText: string;
  phone: string;
  email: string;
  madeBy: string;
  rights: string;
}

const so: LandingContent = {
  nav: {
    day: "Sida uu u shaqeeyo",
    services: "Adeegyada",
    start: "Sida loo bilaabo",
    contact: "Xiriirka",
    login: "Gal dugsigaaga",
    menu: "Liiska bogga",
  },
  heroTitle: "Maamul dugsigaaga si casri ah",
  heroText:
    "Ardayda, macallimiinta, xaadirinta, lacagaha, imtixaannada iyo la xiriirka waalidiinta: dhammaantood hal nidaam ayay ku jiraan.",
  whatsapp: "WhatsApp nagala soo hadal",
  seeServices: "Arag adeegyada",
  schools: "Dugsiyada aan u adeegnay",
  dayTitle: "Hal maalin oo dugsiga ah",
  dayText:
    "Subaxdii ilaa habeenkii, qof kasta shaqadiisa ayuu ku qabtaa taleefankiisa ama kombiyuutarkiisa. Waa tusaale; dadka ku jira waa mala-awaal.",
  day: [
    ["Xaadirinta fasalka", "Macallinku taleefankiisa ayuu ku calaamadiyaa cidda joogta iyo cidda maqan."],
    ["Waalidku wuu ogyahay", "Fariin SMS ah oo ka timaadda magaca dugsiga ayaa u tagta."],
    ["Lacagta bisha", "Xisaabiyuhu lacagta ayuu qaadaa, risiidhkuna isla markiiba wuu diyaar yahay."],
    ["Dhibcaha imtixaanka", "Macallinku dhibcaha ayuu geliyaa. Wadarta iyo kaalinta nidaamka ayaa xisaabiya."],
    ["Natiijada oo guriga taal", "Waalidku natiijada ilmihiisa wuxuu ka arkaa akoonkiisa."],
  ],
  smsFrom: "DUGSIGA",
  sms: [
    "Waalid sharaf leh, Aadan Barre maanta fasalka ma joogo. Fadlan nala soo xiriir.",
    "Xasuusin: lacagta bisha December waa $30.",
    "Berri dugsigu waa fasax. Mahadsanid.",
  ],
  servicesTitle: "Waxa dugsigu u baahan yahay oo dhan",
  services: [
    {
      name: "Ardayda",
      points: [
        ["Diiwaangelinta", "Lambarka aqoonsiga iyo akoonka waalidka iskood ayay u samaysmaan."],
        ["Bogga ardayga", "Xogtiisa, xaadirintiisa, lacagihiisa iyo natiijooyinkiisa oo hal bog ah."],
        ["Soo-gelinta liiska", "Liiskii Excel-ka (CSV) hal mar ku shub."],
        ["Kiisaska ardayda", "Arrimaha anshaxa oo taariikh iyo qof diiwaangeliyay leh."],
      ],
    },
    {
      name: "Macallimiinta",
      points: [
        ["Diiwaanka macallinka", "Xogtiisa, maaddooyinkiisa iyo mushaharkiisa."],
        ["Qoondaynta casharrada", "Fasalka iyo maaddada uu macallin kasta dhigo."],
        ["Waqtiyada shaqada", "Subax, galab ama habeen: adiga ayaa samaysta."],
      ],
    },
    {
      name: "Waxbarashada",
      points: [
        ["Fasallada iyo maaddooyinka", "U samee sida dugsigaagu u kala magacaabo."],
        ["Jadwalka casharrada", "Si toos ah ayaa loo diyaariyaa."],
        ["Dallacsiinta", "Fasalka oo dhan hal mar u dallaci."],
        ["Maktabadda", "Buugaagta, amaahinta iyo soo celinta."],
      ],
    },
    {
      name: "Xaadirinta",
      points: [
        ["Ardayda", "Jooga, maqan, daahay ama fasax."],
        ["Macallimiinta", "Macallin kasta waqtigiisa shaqada."],
        ["Warbixinta", "Maalin, bil ama arday kasta."],
      ],
    },
    {
      name: "Lacagaha",
      points: [
        ["Lacag-qaadista", "Fasal ama qoys ahaan. Waalidku carruurtiisa mar keliya ayuu u bixin karaa."],
        ["Risiidh", "Lambar iyo logo-ga dugsiga ayuu wataa."],
        ["Qayb, hormaris iyo deyn", "Inta hadhay nidaamka ayaa xisaabiya."],
        ["Mushaharka", "Gunno, jaris iyo warqad mushahar."],
        ["Kharash iyo dakhli kale", "Mid kasta qaybtiisa ku diiwaangeli."],
        ["Warbixinta maaliyadda", "Dakhliga, kharashka iyo inta saafi ah."],
      ],
    },
    {
      name: "Imtixaannada",
      points: [
        ["Gelinta dhibcaha", "Macallinku gacan ama Excel ayuu ku geliyaa."],
        ["La socodka", "Arag cidda dhibcaha gudbisay iyo cidda aan weli gudbin."],
        ["Natiijada iyo kaalinta", "Wadarta, celceliska iyo kaalinta si toos ah ayaa loo xisaabiyaa."],
        ["Jadwalka iyo qolalka", "Qolalka iyo fadhiga ardayda."],
        ["Imtixaan online ah", "Link ama QR lagu galo, dhibcahana nidaamka ayaa xisaabiya."],
        ["Faafinta natiijada", "Waalidka iyo ardaygu akoonkooda ayay ku arkaan."],
      ],
    },
    {
      name: "Akoon qof kasta",
      points: [
        ["Waalidka", "Hal akoon ayuu kula socdaa dhammaan carruurtiisa."],
        ["Macallinka", "Fasalladiisa, jadwalkiisa, xaadirinta iyo dhibcaha."],
        ["Ardayga", "Natiijadiisa, lacagtiisa iyo imtixaannada online-ka ah."],
        ["SMS iyo ogeysiisyo", "Hal mar u dir waalidiinta, macallimiinta ama ardayda."],
      ],
    },
    {
      name: "Warbixinnada",
      points: [
        ["In ka badan 80 warbixin", "Daabac, ama u saar PDF iyo Excel."],
        ["Bogga guud", "Xaaladda dugsiga oo jaantusyo ah."],
        ["Kaaliyaha AI", "Su’aal ka weydii xogta dugsigaaga."],
        ["Saddex luqadood", "Soomaali, Ingiriisi iyo Carabi."],
      ],
    },
  ],
  papersTitle: "Waraaqo rasmi ah oo logo\u2060-\u2060gaaga wata",
  papersText: "Dooro naqshadda, nidaamka ayaa xogta ku buuxinaya. Kadib daabac hal arday ama fasalka oo dhan.",
  papers: [
    ["17 naqshadood oo kaarka aqoonsiga ah", "Sawirka ardayga, midabka dugsiga iyo QR."],
    ["Shahaadooyin", "Qalin-jabin, abaalmarin iyo mahadnaq."],
    ["Kaarka natiijada", "PDF, Word ama daabacaad, QR lagu hubiyana wuu wataa."],
    ["Warqadaha dugsiga", "Wareejin, aqbalaad iyo xaqiijin waxbarasho."],
  ],
  addressTitle: "Dugsi kasta ciwaankiisa, xogtiisana isaga kaliya",
  addressText: "Dugsigaagu hore ma u diiwaangashan yahay? Qor ciwaankiisa oo gal akoonkaaga.",
  addressExample: "dugsigaaga",
  addressLabel: "Ciwaanka dugsiga",
  addressGo: "Gal",
  addressHint: "Maamulka, macallimiinta, waalidiinta iyo ardaydu isla ciwaankan ayay ka galaan.",
  addressEmpty: "Marka hore qor ciwaanka dugsigaaga.",
  addressChecking: "Waa la hubinayaa...",
  addressUnknown: "{address} lama helin. Hubi qoraalka, ama maamulka dugsiga weydii ciwaanka saxda ah.",
  safety: [
    ["Xog gooni ah", "Dugsi kale xogtaada ma arki karo, adiguna kiisa ma arki kartid."],
    ["Qof kasta awooddiisa", "Maamul, xisaabiye, macallin ama xoghayn: mid walba shaqadiisa keliya ayuu arkaa."],
    ["Diiwaanka isbeddelka", "Waxaa la hayaa qofka wax beddelay, waxa uu beddelay iyo goorta."],
    ["Kaydin habeen kasta", "Habeen kasta nuqul xogta ah ayaa la kaydiyaa."],
  ],
  startTitle: "Afar tallaabo ayaad ku bilaabaysaa",
  steps: [
    ["Nala soo xiriir", "Waxaan kuu samaynaynaa ciwaanka dugsigaaga."],
    ["Xogta noo dhiib", "Waxaan gelinaynaa ardayda, fasallada iyo macallimiinta aad hadda haysato."],
    ["Tababarka shaqaalaha", "Maamulka, xisaabiyaha iyo macallimiintu way baranayaan sida loo isticmaalo."],
    ["Waad bilaabaysaa", "Annaguna waan kula joognaa mar kasta oo aad caawimaad u baahato."],
  ],
  faqTitle: "Su’aalaha badanaa la is weydiiyo",
  faq: [
    [
      "Ma u baahan yahay in wax la rakibo?",
      "Maya. Waxaad ka gelaysaa internet-ka, taleefan ama kombiyuutar kasta. Haddii aad rabto, taleefankaaga waad ku dari kartaa sida app oo kale.",
    ],
    [
      "Liiska ardayda oo Excel ku jira ma la soo gelin karaa?",
      "Haa. Liiska u kaydi CSV, kadibna hal mar ku shub. Nidaamku wuxuu kuu sheegayaa safafka khaldan ka hor inta aan la kaydin.",
    ],
    [
      "Waalidka aan smartphone haysan sidee ayuu wax u ogaanayaa?",
      "Fariin SMS caadi ah ayaa loo diraa. Taleefan kasta way ku soo dhacdaa.",
    ],
    [
      "Waa imisa qiimuhu?",
      "WhatsApp nagala soo hadal oo noo sheeg tirada ardaydaada. Waxaan kuu sheegaynaa qiimaha ku habboon dugsigaaga.",
    ],
  ],
  contactTitle: "Aan ka wada hadalno dugsigaaga",
  contactText:
    "Su’aal, tusaale toos ah ama bilow: fariin noo soo dir. Badanaa isla maalinta ayaan ku soo jawaabnaa.",
  phone: "Taleefan iyo WhatsApp",
  email: "Email",
  madeBy: "Waxaa sameeyay KULMIS TECH SOLUTIONS",
  rights: "Xuquuqda way dhowran tahay.",
};

const en: LandingContent = {
  nav: {
    day: "How it works",
    services: "Services",
    start: "Getting started",
    contact: "Contact",
    login: "Open your school",
    menu: "Page menu",
  },
  heroTitle: "Run your school the modern way",
  heroText:
    "Students, teachers, attendance, fees, exams and contact with parents: all of it in one system.",
  whatsapp: "Message us on WhatsApp",
  seeServices: "See the services",
  schools: "Schools we have served",
  dayTitle: "One day at school",
  dayText:
    "From morning to night, everyone does their part on their own phone or computer. This is an example; the people in it are made up.",
  day: [
    ["Class attendance", "The teacher marks who is here and who is absent, on a phone."],
    ["The parent knows", "An SMS arrives, sent in the school’s own name."],
    ["The monthly fee", "The cashier takes the payment and the receipt is ready at once."],
    ["Exam marks", "The teacher enters the marks. The system works out totals and positions."],
    ["Results at home", "Parents see their child’s results in their own account."],
  ],
  smsFrom: "SCHOOL",
  sms: [
    "Dear parent, Aadan Barre is not in class today. Please contact us.",
    "Reminder: the December fee is $30.",
    "School is closed tomorrow. Thank you.",
  ],
  servicesTitle: "Everything a school needs",
  services: [
    {
      name: "Students",
      points: [
        ["Registration", "The student ID and the parent’s account are created automatically."],
        ["Student page", "Details, attendance, fees and results on one page."],
        ["List import", "Bring in your Excel list (CSV) in one go."],
        ["Student cases", "Discipline matters, with the date and who recorded them."],
      ],
    },
    {
      name: "Teachers",
      points: [
        ["Teacher records", "Details, subjects and salary."],
        ["Lesson assignments", "Which class and subject each teacher takes."],
        ["Working shifts", "Morning, afternoon or evening: you set them."],
      ],
    },
    {
      name: "Academics",
      points: [
        ["Classes and subjects", "Set up the way your school names them."],
        ["Timetable", "Prepared automatically."],
        ["Promotion", "Move a whole class up in one step."],
        ["Library", "Books, loans and returns."],
      ],
    },
    {
      name: "Attendance",
      points: [
        ["Students", "Present, absent, late or excused."],
        ["Teachers", "Each teacher’s own working hours."],
        ["Reports", "By day, by month or by student."],
      ],
    },
    {
      name: "Fees",
      points: [
        ["Collecting fees", "By class or by family. A parent can pay for all their children at once."],
        ["Receipts", "Numbered, with the school’s logo."],
        ["Part, advance and debt", "The system works out what is left."],
        ["Salaries", "Bonuses, deductions and payslips."],
        ["Expenses and other income", "Each recorded under its own category."],
        ["Finance report", "Income, expenses and what remains."],
      ],
    },
    {
      name: "Exams",
      points: [
        ["Entering marks", "Teachers type them in or upload Excel."],
        ["Progress", "See who has submitted marks and who has not."],
        ["Results and positions", "Totals, averages and positions are worked out automatically."],
        ["Schedule and halls", "Exam halls and student seating."],
        ["Online exams", "Opened by link or QR, and marked by the system."],
        ["Publishing results", "Parents and students see them in their accounts."],
      ],
    },
    {
      name: "An account for everyone",
      points: [
        ["Parents", "One account follows all of their children."],
        ["Teachers", "Their classes, timetable, attendance and marks."],
        ["Students", "Their results, fees and online exams."],
        ["SMS and notices", "Send to all parents, teachers or students at once."],
      ],
    },
    {
      name: "Reports",
      points: [
        ["More than 80 reports", "Print them, or save as PDF and Excel."],
        ["Dashboard", "The state of the school, in charts."],
        ["AI assistant", "Ask a question about your school’s data."],
        ["Three languages", "Somali, English and Arabic."],
      ],
    },
  ],
  papersTitle: "Official papers with your logo",
  papersText: "Choose a design and the system fills in the details. Then print one student or a whole class.",
  papers: [
    ["17 ID card designs", "Student photo, school colour and QR."],
    ["Certificates", "Graduation, awards and appreciation."],
    ["Report cards", "PDF, Word or print, with a QR to check them."],
    ["School letters", "Transfer, admission and proof of study."],
  ],
  addressTitle: "Every school has its own address, and its data stays its own",
  addressText: "Is your school already registered? Type its address and sign in.",
  addressExample: "yourschool",
  addressLabel: "School address",
  addressGo: "Open",
  addressHint: "Management, teachers, parents and students all sign in at this address.",
  addressEmpty: "Type your school’s address first.",
  addressChecking: "Checking...",
  addressUnknown: "{address} was not found. Check the spelling, or ask the school office for the right address.",
  safety: [
    ["Separate data", "No other school can see your data, and you cannot see theirs."],
    ["Each role its own access", "Manager, cashier, teacher or reception: each sees only their own work."],
    ["A record of changes", "Who changed something, what they changed and when."],
    ["Saved every night", "A copy of the data is stored every night."],
  ],
  startTitle: "Four steps to get started",
  steps: [
    ["Contact us", "We set up your school’s address."],
    ["Give us your data", "We enter the students, classes and teachers you have now."],
    ["Staff training", "Management, the cashier and teachers learn how to use it."],
    ["You begin", "And we stay with you whenever you need help."],
  ],
  faqTitle: "Common questions",
  faq: [
    [
      "Do we have to install anything?",
      "No. You open it over the internet, on any phone or computer. If you like, you can add it to your phone like an app.",
    ],
    [
      "Can we bring in a student list from Excel?",
      "Yes. Save the list as CSV and upload it in one go. The system shows you the rows with mistakes before anything is saved.",
    ],
    ["What about a parent without a smartphone?", "They get an ordinary SMS. It reaches any phone."],
    [
      "How much does it cost?",
      "Message us on WhatsApp and tell us how many students you have. We will give you the price that fits your school.",
    ],
  ],
  contactTitle: "Let’s talk about your school",
  contactText: "A question, a live demo or getting started: send us a message. We usually reply the same day.",
  phone: "Phone and WhatsApp",
  email: "Email",
  madeBy: "Developed by KULMIS TECH SOLUTIONS",
  rights: "All rights reserved.",
};

const ar: LandingContent = {
  nav: {
    day: "كيف يعمل",
    services: "الخدمات",
    start: "كيف تبدأ",
    contact: "تواصل معنا",
    login: "ادخل إلى مدرستك",
    menu: "قائمة الصفحة",
  },
  heroTitle: "أدِر مدرستك بطريقة عصرية",
  heroText: "الطلاب والمعلمون والحضور والرسوم والامتحانات والتواصل مع أولياء الأمور: كلها في نظام واحد.",
  whatsapp: "راسلنا عبر واتساب",
  seeServices: "شاهد الخدمات",
  schools: "المدارس التي خدمناها",
  dayTitle: "يوم واحد في المدرسة",
  dayText: "من الصباح إلى المساء، يؤدي كل شخص عمله من هاتفه أو حاسوبه. هذا مثال، والأسماء فيه غير حقيقية.",
  day: [
    ["حضور الفصل", "يسجّل المعلم الحاضرين والغائبين من هاتفه."],
    ["ولي الأمر على علم", "تصله رسالة نصية باسم المدرسة نفسها."],
    ["رسوم الشهر", "يستلم المحاسب المبلغ، ويكون الإيصال جاهزًا فورًا."],
    ["درجات الامتحان", "يُدخل المعلم الدرجات، ويحسب النظام المجموع والترتيب."],
    ["النتيجة في البيت", "يرى ولي الأمر نتيجة ابنه من حسابه."],
  ],
  smsFrom: "المدرسة",
  sms: [
    "ولي الأمر الكريم، آدم بري غائب عن الفصل اليوم. نرجو التواصل معنا.",
    "تذكير: رسوم شهر ديسمبر 30 دولارًا.",
    "المدرسة في إجازة غدًا. شكرًا لكم.",
  ],
  servicesTitle: "كل ما تحتاجه المدرسة",
  services: [
    {
      name: "الطلاب",
      points: [
        ["التسجيل", "يُنشأ رقم الطالب وحساب ولي الأمر تلقائيًا."],
        ["صفحة الطالب", "بياناته وحضوره ورسومه ونتائجه في صفحة واحدة."],
        ["استيراد القوائم", "أدخل قائمة Excel ‏(CSV) دفعة واحدة."],
        ["قضايا الطلاب", "الأمور السلوكية مع التاريخ واسم من سجّلها."],
      ],
    },
    {
      name: "المعلمون",
      points: [
        ["سجل المعلم", "بياناته ومواده وراتبه."],
        ["توزيع الدروس", "الفصل والمادة التي يدرّسها كل معلم."],
        ["فترات العمل", "صباحية أو مسائية أو ليلية: أنت من يحددها."],
      ],
    },
    {
      name: "الشؤون الدراسية",
      points: [
        ["الفصول والمواد", "رتّبها بالأسماء التي تستخدمها مدرستك."],
        ["جدول الحصص", "يُعدّ تلقائيًا."],
        ["الترفيع", "انقل الفصل كاملًا في خطوة واحدة."],
        ["المكتبة", "الكتب والإعارة والإرجاع."],
      ],
    },
    {
      name: "الحضور",
      points: [
        ["الطلاب", "حاضر أو غائب أو متأخر أو معذور."],
        ["المعلمون", "لكل معلم ساعات عمله."],
        ["التقارير", "حسب اليوم أو الشهر أو الطالب."],
      ],
    },
    {
      name: "الرسوم",
      points: [
        ["تحصيل الرسوم", "حسب الفصل أو الأسرة. ويمكن لولي الأمر أن يدفع عن جميع أبنائه مرة واحدة."],
        ["الإيصالات", "مرقّمة وتحمل شعار المدرسة."],
        ["الجزئي والمقدّم والدَّين", "يحسب النظام المبلغ المتبقي."],
        ["الرواتب", "المكافآت والخصومات وقسيمة الراتب."],
        ["المصروفات والإيرادات الأخرى", "سجّل كلًّا منها في فئته."],
        ["التقرير المالي", "الإيرادات والمصروفات والصافي."],
      ],
    },
    {
      name: "الامتحانات",
      points: [
        ["إدخال الدرجات", "يكتبها المعلم أو يرفعها من Excel."],
        ["المتابعة", "اعرف من سلّم الدرجات ومن لم يسلّمها بعد."],
        ["النتائج والترتيب", "يُحسب المجموع والمعدل والترتيب تلقائيًا."],
        ["الجدول والقاعات", "القاعات وأماكن جلوس الطلاب."],
        ["امتحانات إلكترونية", "تُفتح برابط أو رمز QR ويصححها النظام."],
        ["نشر النتائج", "يراها أولياء الأمور والطلاب في حساباتهم."],
      ],
    },
    {
      name: "حساب لكل شخص",
      points: [
        ["ولي الأمر", "يتابع جميع أبنائه من حساب واحد."],
        ["المعلم", "فصوله وجدوله والحضور والدرجات."],
        ["الطالب", "نتائجه ورسومه وامتحاناته الإلكترونية."],
        ["الرسائل والإشعارات", "أرسلها مرة واحدة إلى أولياء الأمور أو المعلمين أو الطلاب."],
      ],
    },
    {
      name: "التقارير",
      points: [
        ["أكثر من 80 تقريرًا", "اطبعها أو احفظها بصيغة PDF وExcel."],
        ["اللوحة الرئيسية", "حالة المدرسة في رسوم بيانية."],
        ["مساعد الذكاء الاصطناعي", "اسأله عن بيانات مدرستك."],
        ["ثلاث لغات", "الصومالية والإنجليزية والعربية."],
      ],
    },
  ],
  papersTitle: "وثائق رسمية تحمل شعارك",
  papersText: "اختر التصميم وسيملأ النظام البيانات. ثم اطبع لطالب واحد أو للفصل كله.",
  papers: [
    ["17 تصميمًا لبطاقة الهوية", "صورة الطالب ولون المدرسة ورمز QR."],
    ["الشهادات", "التخرج والجوائز والتقدير."],
    ["بطاقة النتائج", "PDF أو Word أو طباعة، مع رمز QR للتحقق منها."],
    ["خطابات المدرسة", "النقل والقبول وإثبات الدراسة."],
  ],
  addressTitle: "لكل مدرسة عنوانها، وبياناتها لها وحدها",
  addressText: "هل مدرستك مسجّلة بالفعل؟ اكتب عنوانها وادخل إلى حسابك.",
  addressExample: "yourschool",
  addressLabel: "عنوان المدرسة",
  addressGo: "ادخل",
  addressHint: "تدخل الإدارة والمعلمون وأولياء الأمور والطلاب من هذا العنوان نفسه.",
  addressEmpty: "اكتب عنوان مدرستك أولًا.",
  addressChecking: "جارٍ التحقق...",
  addressUnknown: "لم يُعثر على {address}. تأكد من الكتابة، أو اسأل إدارة المدرسة عن العنوان الصحيح.",
  safety: [
    ["بيانات مستقلة", "لا تستطيع أي مدرسة أخرى رؤية بياناتك، ولا ترى أنت بياناتها."],
    ["لكل شخص صلاحياته", "المدير والمحاسب والمعلم والاستقبال: كلٌّ يرى عمله فقط."],
    ["سجل التغييرات", "من غيّر، وماذا غيّر، ومتى."],
    ["حفظ كل ليلة", "تُحفظ نسخة من البيانات كل ليلة."],
  ],
  startTitle: "أربع خطوات للبدء",
  steps: [
    ["تواصل معنا", "نجهّز عنوان مدرستك."],
    ["سلّمنا بياناتك", "نُدخل الطلاب والفصول والمعلمين الموجودين لديك الآن."],
    ["تدريب الموظفين", "تتعلم الإدارة والمحاسب والمعلمون طريقة الاستخدام."],
    ["تبدأ العمل", "ونبقى معك كلما احتجت إلى مساعدة."],
  ],
  faqTitle: "أسئلة شائعة",
  faq: [
    [
      "هل نحتاج إلى تثبيت أي شيء؟",
      "لا. تفتحه عبر الإنترنت من أي هاتف أو حاسوب. وإن أردت، يمكنك إضافته إلى هاتفك مثل أي تطبيق.",
    ],
    [
      "هل يمكن إدخال قائمة الطلاب من Excel؟",
      "نعم. احفظ القائمة بصيغة CSV وارفعها دفعة واحدة. ويعرض لك النظام الصفوف التي فيها أخطاء قبل الحفظ.",
    ],
    ["ماذا عن ولي الأمر الذي لا يملك هاتفًا ذكيًا؟", "تصله رسالة نصية عادية، وهي تصل إلى أي هاتف."],
    ["كم السعر؟", "راسلنا عبر واتساب وأخبرنا بعدد طلابك، وسنخبرك بالسعر المناسب لمدرستك."],
  ],
  contactTitle: "لنتحدث عن مدرستك",
  contactText: "سؤال أو عرض مباشر أو البدء: أرسل لنا رسالة. نردّ عادةً في اليوم نفسه.",
  phone: "الهاتف وواتساب",
  email: "البريد الإلكتروني",
  madeBy: "تطوير KULMIS TECH SOLUTIONS",
  rights: "جميع الحقوق محفوظة.",
};

export const LANDING: Record<Lang, LandingContent> = { en, so, ar };
