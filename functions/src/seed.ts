import { ensureDefaultAdmin, ensureSeedData, getDefaultAdminCredentials } from "./lib/seed.js";

async function main() {
  await ensureSeedData();
  const admin = await ensureDefaultAdmin({ allowCreate: true });
  const credentials = getDefaultAdminCredentials();

  console.log(
    JSON.stringify(
      {
        ok: true,
        admin: {
          uid: admin.uid,
          username: credentials.username,
          email: credentials.email
        }
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
