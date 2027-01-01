
import { createHash } from "crypto";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  let createdRequestId = null;
  let SUPABASE_URL;
  let SERVICE_KEY;

  try {
    SUPABASE_URL =
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    SERVICE_KEY =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    const HOSPITAL_SECRET =
      process.env.HOSPITAL_CODE_SECRET;

    if (!SUPABASE_URL || !SERVICE_KEY) {
      throw new Error("Server configuration is incomplete.");
    }

    const {
      customer_name,
      customer_email,
      customer_phone,
      image_path,
      hospital_name,
      hospital_code,
      products
    } = req.body || {};

    // CUSTOMER VALIDATION

    if (
      typeof customer_name !== "string" ||
      customer_name.trim().length < 2 ||
      customer_name.trim().length > 150
    ) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid customer name."
      });
    }

    if (
      typeof customer_email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer_email.trim())
    ) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid email address."
      });
    }

    if (
      customer_phone !== undefined &&
      customer_phone !== null &&
      (
        typeof customer_phone !== "string" ||
        customer_phone.length > 30
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid phone number."
      });
    }

    // PRESCRIPTION UPLOAD REFERENCE VALIDATION
    // Must match create-prescription-upload.js

    const validPath =
      typeof image_path === "string" &&
      /^prescriptions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/i
        .test(image_path);

    if (!validPath) {
      return res.status(400).json({
        success: false,
        error: "Invalid prescription upload reference."
      });
    }

    // VERIFY THAT THE FILE EXISTS IN SUPABASE

    const encodedPath = image_path
      .split("/")
      .map(encodeURIComponent)
      .join("/");

    const storageResponse = await fetch(
      SUPABASE_URL.replace(/\/+$/, "") +
      "/storage/v1/object/authenticated/" +
      "prescription-images/" +
      encodedPath,
      {
        method: "HEAD",
        headers: {
          apikey: SERVICE_KEY,
          Authorization: "Bearer " + SERVICE_KEY
        }
      }
    );

    if (!storageResponse.ok) {
      return res.status(400).json({
        success: false,
        error: "Prescription file not found. Please upload it again."
      });
    }

    // VALIDATE SELECTED PRODUCTS

    if (
      !Array.isArray(products) ||
      products.length === 0 ||
      products.length > 50
    ) {
      return res.status(400).json({
        success: false,
        error: "Your cart must contain prescription-required products."
      });
    }

    const seenIds = new Set();

    for (const item of products) {
      const id = String(item.product_id ?? "");
      const quantity = Number(item.quantity);

      if (
        !/^\d+$/.test(id) ||
        seenIds.has(id) ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > 100
      ) {
        return res.status(400).json({
          success: false,
          error: "Invalid prescription product or quantity."
        });
      }

      seenIds.add(id);
    }

    // VERIFY PRODUCTS AGAINST SUPABASE CATALOGUE

    const productResponse = await fetch(
      SUPABASE_URL.replace(/\/+$/, "") +
      "/rest/v1/products" +
      "?select=id,product_name,prescription_required,requires_hospital_code" +
      "&limit=1000",
      {
        headers: {
          apikey: SERVICE_KEY,
          Authorization: "Bearer " + SERVICE_KEY
        }
      }
    );

    if (!productResponse.ok) {
      throw new Error("Unable to verify selected products.");
    }

    const catalogue = await productResponse.json();

    const verifiedProducts = [];

    for (const item of products) {
      const product = catalogue.find(
        p => String(p.id) === String(item.product_id)
      );

      if (
        !product ||
        String(product.prescription_required || "")
          .trim()
          .toLowerCase() !== "yes"
      ) {
        return res.status(400).json({
          success: false,
          error: "A selected product is not eligible for prescription submission."
        });
      }

      verifiedProducts.push({
        product_id: String(product.id),
        product_name: product.product_name,
        quantity: Number(item.quantity)
      });
    }

    // HOSPITAL CODE REQUIREMENT

    const hospitalCodeRequired = verifiedProducts.some(item => {
      const product = catalogue.find(
        p => String(p.id) === item.product_id
      );

      return product.requires_hospital_code === true;
    });

    let hospitalVerified = false;
    let cleanHospitalName = null;

    if (
      hospital_name !== undefined &&
      hospital_name !== null
    ) {
      if (
        typeof hospital_name !== "string" ||
        hospital_name.trim().length > 200
      ) {
        return res.status(400).json({
          success: false,
          error: "Invalid hospital name."
        });
      }

      cleanHospitalName = hospital_name.trim() || null;
    }

    if (
      hospitalCodeRequired &&
      (
        typeof hospital_code !== "string" ||
        !hospital_code.trim() ||
        !cleanHospitalName
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "A hospital name and verification code are required for the selected product."
      });
    }

    if (hospital_code) {
      if (
        typeof hospital_code !== "string" ||
        !cleanHospitalName ||
        !HOSPITAL_SECRET
      ) {
        return res.status(400).json({
          success: false,
          error: "Hospital name and verification setup are required."
        });
      }

      const normalizedCode =
        hospital_code.trim().toUpperCase();

      const codeHash = createHash("sha256")
        .update(HOSPITAL_SECRET + ":" + normalizedCode)
        .digest("hex");

      const hospitalResponse = await fetch(
        SUPABASE_URL.replace(/\/+$/, "") +
        "/rest/v1/partner_hospitals" +
        "?hospital_code_hash=eq." +
        encodeURIComponent(codeHash) +
        "&select=hospital_name,is_active",
        {
          headers: {
            apikey: SERVICE_KEY,
            Authorization: "Bearer " + SERVICE_KEY
          }
        }
      );

      const hospitals = await hospitalResponse.json();

      if (
        !hospitalResponse.ok ||
        !Array.isArray(hospitals) ||
        hospitals.length !== 1 ||
        hospitals[0].is_active !== true ||
        hospitals[0].hospital_name.trim().toLowerCase() !==
          cleanHospitalName.toLowerCase()
      ) {
        return res.status(400).json({
          success: false,
          error: "Hospital name or verification code is incorrect."
        });
      }

      hospitalVerified = true;
    }

    // CREATE PRESCRIPTION REQUEST

    const insertResponse = await fetch(
      SUPABASE_URL.replace(/\/+$/, "") +
      "/rest/v1/prescription_requests",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SERVICE_KEY,
          Authorization: "Bearer " + SERVICE_KEY,
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          customer_name: customer_name.trim(),
          customer_email: customer_email.trim().toLowerCase(),
          customer_phone: customer_phone
            ? customer_phone.trim()
            : null,
          image_path,
          hospital_name: cleanHospitalName,
          hospital_code_verified: hospitalVerified,
          status: "pending",
          ocr_status: "pending"
        })
      }
    );

    const inserted = await insertResponse.json();

    if (
      !insertResponse.ok ||
      !Array.isArray(inserted) ||
      !inserted.length
    ) {
      throw new Error("Unable to register prescription request.");
    }

    createdRequestId = inserted[0].id;

    // LINK PRESCRIPTION TO SELECTED PRODUCTS

    const itemRows = verifiedProducts.map(item => ({
      prescription_request_id: createdRequestId,
      product_id: item.product_id,
      product_name: item.product_name,
      quantity: item.quantity
    }));

    const itemResponse = await fetch(
      SUPABASE_URL.replace(/\/+$/, "") +
      "/rest/v1/prescription_request_items",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SERVICE_KEY,
          Authorization: "Bearer " + SERVICE_KEY,
          Prefer: "return=minimal"
        },
        body: JSON.stringify(itemRows)
      }
    );

    if (!itemResponse.ok) {
      throw new Error("Unable to link prescription to selected products.");
    }

    return res.status(201).json({
      success: true,
      message: "Prescription submitted for pharmacist review.",
      request_id: createdRequestId,
      status: "pending"
    });

  } catch (error) {
    console.error("Prescription submission error:", error);

    // CLEAN UP INCOMPLETE REQUEST

    if (createdRequestId && SUPABASE_URL && SERVICE_KEY) {
      try {
        await fetch(
          SUPABASE_URL.replace(/\/+$/, "") +
          "/rest/v1/prescription_requests?id=eq." +
          encodeURIComponent(createdRequestId),
          {
            method: "DELETE",
            headers: {
              apikey: SERVICE_KEY,
              Authorization: "Bearer " + SERVICE_KEY
            }
          }
        );
      } catch (cleanupError) {
        console.error("Prescription cleanup failed.");
      }
    }

    return res.status(500).json({
      success: false,
      error: "Unable to submit prescription. Please try again."
    });
  }
}
