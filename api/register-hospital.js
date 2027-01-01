
import { createHash, randomBytes } from "crypto";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
    });
  }

  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    const { hospital_name } = req.body || {};

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Administrator login required."
      });
    }

    if (
      typeof hospital_name !== "string" ||
      !hospital_name.trim() ||
      hospital_name.trim().length > 200
    ) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid hospital name."
      });
    }

    const supabaseUrl =
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const serviceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    const codeSecret =
      process.env.HOSPITAL_CODE_SECRET;

    if (!supabaseUrl || !serviceKey || !codeSecret) {
      return res.status(500).json({
        success: false,
        error: "Server configuration is incomplete."
      });
    }

    // Verify the administrator's Supabase login.
    const userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${token}`
        }
      }
    );

    if (!userResponse.ok) {
      return res.status(401).json({
        success: false,
        error: "Invalid or expired login."
      });
    }

    const user = await userResponse.json();

    // Check administrator privileges.
    const adminUrl = new URL(
      "/rest/v1/admin_users",
      supabaseUrl
    );

    adminUrl.searchParams.set("select", "user_id");
    adminUrl.searchParams.set("user_id", `eq.${user.id}`);
    adminUrl.searchParams.set("limit", "1");

    const adminResponse = await fetch(adminUrl, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });

    if (!adminResponse.ok) {
      throw new Error("Administrator check failed.");
    }

    const admins = await adminResponse.json();

    if (!admins.length) {
      return res.status(403).json({
        success: false,
        error: "Administrator access denied."
      });
    }

    // Generate a unique hospital code.
    const hospitalCode = randomBytes(12)
      .toString("hex")
      .toUpperCase();

    const codeHash = createHash("sha256")
      .update(`${codeSecret}:${hospitalCode}`)
      .digest("hex");

    // Register hospital and store only the code hash.
    const insertResponse = await fetch(
      `${supabaseUrl}/rest/v1/partner_hospitals`,
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          hospital_name: hospital_name.trim(),
          hospital_code_hash: codeHash,
          is_active: true
        })
      }
    );

    if (!insertResponse.ok) {
      throw new Error("Hospital registration failed.");
    }

    return res.status(201).json({
      success: true,
      hospital_name: hospital_name.trim(),
      hospital_code: hospitalCode,
      message:
        "Hospital registered. Save this code securely; it will not be displayed again."
    });

  } catch (error) {
    console.error("Hospital registration error:", error.message);

    return res.status(500).json({
      success: false,
      error: "Unable to register hospital."
    });
  }
}
