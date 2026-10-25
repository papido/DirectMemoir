# Matches RevenueCat's upstream fix: put the existing designated initializer in
# the struct body to suppress Swift's conflicting synthesized memberwise one.
# https://github.com/RevenueCat/purchases-ios/commit/870899891ac9a05118ae6ee16d4ae189b2c1eac2
# Scope this workaround to native SDK versions affected by Swift 6.4's
# synthesized memberwise initializer; newer fixed versions are untouched.
def patch_revenuecat_swift!(pods_root, version)
  return unless %w[5.32.0 5.38.2].include?(version)

  path = File.join(pods_root, 'RevenueCat', 'Sources', 'Paywalls', 'PaywallColor.swift')
  contents = File.read(path)
  marker = '    fileprivate var _underlyingColor: (any Sendable)?'
  initializer = <<~'SWIFT'
      /// "Designated" initializer
      private init(stringRepresentation: String, underlyingColor: (any Sendable)?) {
          self.stringRepresentation = stringRepresentation
          self._underlyingColor = underlyingColor
      }
  SWIFT
  # Preserve the four-space Swift indentation after Ruby's heredoc dedenting.
  initializer = initializer.lines.map { |line| "    #{line}" }.join
  return if contents.include?("#{marker}\n\n#{initializer}")
  unless contents.include?(marker) && contents.scan(initializer).length == 1
    raise 'RevenueCat 5.32.0 source differs from the expected Swift compatibility patch.'
  end
  contents = contents.sub(initializer, '').sub(marker, "#{marker}\n\n#{initializer}")
  File.chmod(File.stat(path).mode | 0200, path)
  File.write(path, contents)
end
