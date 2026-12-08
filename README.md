# מד נת"צ — Free-Natz

אפליקציית ווב (PWA) שבודקת לפי המיקום והשעה אם מותר לך לנסוע בנת"צ הקרוב. חיה ב:
- https://free-natz.surge.sh
- https://natz-lane-aviel.surge.sh

מה יש כאן:
- src/       קוד האפליקציה (React+TypeScript) וקובץ הנתונים lanes.json (1008 קטעי נת"צ)
- build.sh   סקריפט הבנייה והפריסה
- dist/      קבצים סטטיים שהפריסה צריכה (sw.js, manifest)
- package.json  תלויות לבנייה

בנייה ופריסה מחדש:
1. npm install
2. npm i -g surge  (פעם אחת)
3. bash build.sh   (בונה ומפרסם ל-free-natz.surge.sh ול-natz-lane-aviel.surge.sh; דורש התחברות לחשבון surge של shaaraviel@gmail.com)

עריכת נת"צ: כל השינוי ב-src/lanes.json — מבנה הרשומה מתואר בקצרה בתחילת App.tsx.
שרת הדיווחות: קוד ה-Cloudflare Worker לא כלול כאן (חי בחשבון Cloudflare של shaaraviel@gmail.com).

## נתונים
מאגר "נתיבי העדפה קיימים" של משרד התחבורה (data.gov.il), רישיון CC-BY. מיקומי הקווים הותאמו לכבישים לפי OpenStreetMap.
