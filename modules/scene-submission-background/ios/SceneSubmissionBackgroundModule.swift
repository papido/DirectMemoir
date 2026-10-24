import ExpoModulesCore
import UIKit

public class SceneSubmissionBackgroundModule: Module {
  private var submissionTask: UIBackgroundTaskIdentifier = .invalid

  private func endSubmissionTask() {
    guard submissionTask != .invalid else { return }
    let task = submissionTask
    submissionTask = .invalid
    UIApplication.shared.endBackgroundTask(task)
  }

  public func definition() -> ModuleDefinition {
    Name("SceneSubmissionBackground")

    OnDestroy {
      DispatchQueue.main.async { self.endSubmissionTask() }
    }

    AsyncFunction("beginBackgroundExecution") { () -> Void in
      guard self.submissionTask == .invalid else { return }
      self.submissionTask = UIApplication.shared.beginBackgroundTask(withName: "Submit scene render") { [weak self] in
        self?.endSubmissionTask()
      }
    }.runOnQueue(.main)

    AsyncFunction("endBackgroundExecution") { () -> Void in
      self.endSubmissionTask()
    }.runOnQueue(.main)
  }
}
