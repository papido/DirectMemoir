Pod::Spec.new do |s|
  s.name = 'SceneReferenceComposer'
  s.version = '1.0.0'
  s.summary = 'Apple Vision person extraction and Core Image scene compositing'
  s.description = s.summary
  s.license = { :type => 'Proprietary' }
  s.author = 'DirectMemoir'
  s.homepage = 'https://directmemoir.com'
  s.source = { :path => '.' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Vision', 'CoreImage', 'CoreML', 'ImageIO'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
