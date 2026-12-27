import { NextResponse } from "next/server";
import { steamLoginUrl } from "@/lib/steam";

export async function GET() {
  return NextResponse.redirect(steamLoginUrl());
}
