import app from './app.js';
import { get } from './db.js';

const port = Number(process.env.PORT || 3000);
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Сайт ажиллаж байна: http://localhost:${port}`);
  if (!get("SELECT 1 FROM users WHERE role = 'admin'")) console.log('Админ бүртгэл алга. "npm run setup" ажиллуулна уу.');
});
