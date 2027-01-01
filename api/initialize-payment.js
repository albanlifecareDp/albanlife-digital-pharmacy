
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const {
      email,
      cart,
      customerName,
      customerPhone,
      deliveryAddress
    } = req.body || {};

    // VALIDATE CUSTOMER DETAILS

    if (
      typeof email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof customerName !== "string" ||
      !customerName.trim() ||
      typeof customerPhone !== "string" ||
      !customerPhone.trim() ||
      typeof deliveryAddress !== "string" ||
      !deliveryAddress.trim() ||
      !Array.isArray(cart) ||
      cart.length === 0 ||
      cart.length > 50
    ) {
      return res.status(400).json({
        error: "Valid customer details and shopping cart are required."
      });
    }

    // ENVIRONMENT VARIABLES

    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const publicKey = process.env.PAYSTACK_PUBLIC_KEY;
    const supabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL;

const supabaseKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (
      !secretKey ||
      !publicKey ||
      !supabaseUrl ||
      !supabaseKey ||
      !serviceKey
    ) {
      return res.status(500).json({
        error: "Payment service is not configured."
      });
    }

    // VERIFY PRODUCTS FROM SUPABASE

    const productResponse = await fetch(
      `${supabaseUrl}/rest/v1/products?select=*&limit=1000`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`
        }
      }
    );

    if (!productResponse.ok) {
      throw new Error("Could not verify product catalogue.");
    }

    const products = await productResponse.json();

    let totalNaira = 0;
    const verifiedItems = [];

    for (const item of cart) {
      const quantity = Number(item.quantity);

      if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 100
      ) {
        return res.status(400).json({
          error: "Invalid product quantity."
        });
      }

      const product = products.find(p => {
        if (item.item_no != null && item.item_no !== "") {
          return String(p.item_no) === String(item.item_no);
        }

        return p.product_name === item.product_name;
      });

      if (!product) {
        return res.status(400).json({
          error: "A selected product could not be verified."
        });
      }

      const price = Number(
        product.selling_price_ngn ??
        product.suggested_price_ngn ??
        0
      );

      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({
          error: "A product has an invalid price."
        });
      }

      if (
        product.stock_quantity !== null &&
        product.stock_quantity !== undefined &&
        product.stock_quantity !== "" &&
        Number(product.stock_quantity) < quantity
      ) {
        return res.status(400).json({
          error: `Insufficient stock for ${product.product_name}.`
        });
      }

      totalNaira += price * quantity;

      verifiedItems.push({
        product_name: product.product_name,
        item_no: product.item_no ?? null,
        quantity,
        unit_price: price
      });
    }

    // CALCULATE VERIFIED PAYMENT

    const amountKobo = Math.round(totalNaira * 100);

    if (
      !Number.isSafeInteger(amountKobo) ||
      amountKobo <= 0
    ) {
      return res.status(400).json({
        error: "Invalid payment amount."
      });
    }

    // INITIALIZE PAYSTACK PAYMENT

    const paymentResponse = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: email.trim(),
          amount: amountKobo,
          currency: "NGN",
          metadata: {
            pharmacy: "AlbanLife Care Digital Pharmacy",
            total_kobo: amountKobo,
            items: verifiedItems
          }
        })
      }
    );

    const paymentResult = await paymentResponse.json();

    if (!paymentResponse.ok || !paymentResult.status) {
      return res.status(502).json({
        error: "Unable to initialize payment. Please try again."
      });
    }

    const reference = paymentResult.data.reference;

    // SAVE PENDING ORDER TO SUPABASE

    const order = {
      customer_name: customerName.trim(),
      customer_email: email.trim(),
      customer_phone: customerPhone.trim(),
      delivery_address: deliveryAddress.trim(),
      items: verifiedItems,
      amount_kobo: amountKobo,
      total_amount_kobo: amountKobo,
      currency: "NGN",
      payment_reference: reference,
      payment_status: "pending"
    };

    const orderResponse = await fetch(
      `${supabaseUrl}/rest/v1/orders`,
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify(order)
      }
    );

    if (!orderResponse.ok) {
      console.error(
        "Supabase order save failed:",
        orderResponse.status
      );

      return res.status(500).json({
        error: "Unable to save your order. Please contact support before attempting another payment."
      });
    }

    // RETURN PAYMENT ACCESS CODE

    return res.status(200).json({
      success: true,
      public_key: publicKey,
      access_code: paymentResult.data.access_code,
      reference: reference
    });

  } catch (error) {
    console.error("Payment initialization error:", error);

    return res.status(500).json({
      error: "Payment initialization failed. Please try again."
    });
  }
}
