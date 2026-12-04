import { eq } from "drizzle-orm";
import { auth } from "../src/server/auth";
import { db, pool } from "../src/server/db";
import { user } from "../src/server/db/schema";

try {
  const email = process.env.BOTBOT_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOTBOT_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Set BOTBOT_ADMIN_EMAIL and BOTBOT_ADMIN_PASSWORD");
  const existing = await db.query.user.findFirst({ where: eq(user.email, email) });
  if (existing?.role === "admin") {
    console.info("Administrator already initialized");
  } else {
    if (existing) throw new Error("An existing ordinary account cannot be promoted by this command");
    const registered = await auth.api.signUpEmail({ body: { email, password, name: "平台管理员" } });
    await db.update(user).set({ role: "admin" }).where(eq(user.id, registered.user.id));
    console.info("Administrator initialized");
  }
} finally {
  await pool.end();
}
