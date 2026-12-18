# מד נת"צ — Free-Natz

אפליקציית ווב (PWA) שבודקת לפי המיקום והשעה אם מותר לך לנסוע בנת"צ הקרוב. חיה ב:
- https://free-natz.surge.sh  (הכתובת הראשית)
- https://natz-lane-aviel.surge.sh
- https://avielshaar.github.io/natz-meter/  (דמו חי מתוך הריפו הזה)

מה יש כאן:
- src/       קוד האפליקציה (React+TypeScript) וקובץ הנתונים lanes.json (1008 קטעי נת"צ)
- build.sh   סקריפט הבנייה והפריסה
- dist/      הבנייה המוכנה של האפליקציה (index.html, app.<build>.js, style.<build>.css, sw.js, manifest.webmanifest) — מקומיט לריפו, ומשם גיטהאב מגיש את הדמו ב-avielshaar.github.io/natz-meter/
- package.json  תלויות לבנייה

בנייה ופריסה מחדש:
1. npm install
2. npm i -g surge  (פעם אחת)
3. bash build.sh   (בונה ומפרסם ל-free-natz.surge.sh ול-natz-lane-aviel.surge.sh; דורש התחברות לחשבון surge של shaaraviel@gmail.com)

עריכת נת"צ: כל השינוי ב-src/lanes.json — מבנה הרשומה מתואר בקצרה בתחילת App.tsx.
שרת הדיווחות: קוד ה-Cloudflare Worker לא כלול כאן (חי בחשבון Cloudflare של shaaraviel@gmail.com).

## נתונים
מאגר "נתיבי העדפה קיימים" של משרד התחבורה (data.gov.il), רישיון CC-BY. מיקומי הקווים הותאמו לכבישים לפי OpenStreetMap.
