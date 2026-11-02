package com.directmemoir.rewardsafety

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.NetworkInterface

class RewardSafetyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RewardSafety")

    AsyncFunction("getConnectionSignals") {
      val context = requireNotNull(appContext.reactContext) { "App context unavailable" }
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      val capabilities = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
      // VPNs need not use tun0. Check the OS transport as well as the requested
      // active interface; never scan installed apps or claim this detects proxies.
      val vpn = capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
      val interfaces = NetworkInterface.getNetworkInterfaces()
      val tun0 = interfaces?.toList()?.any { it.name == "tun0" && it.isUp } == true
      mapOf("vpnDetected" to (vpn || tun0))
    }
  }
}
