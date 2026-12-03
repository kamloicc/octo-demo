# Medialine demo: Customer Gateway (Octopus + Argo CD)

Octopus space `medialine-platform`, project `customer-gateway`. One overlay per customer and environment.
Octopus's "Update Argo CD Application Image Tags" step edits only `newTag` in each overlay's
kustomization.yaml; Argo CD syncs it. The gateway is played by podinfo.

Apply the Applications once:  kubectl apply -f gitops/argocd-apps/medialine/
Lahntal Stadtwerke's apps exist before its Octopus tenant does, so onboarding it live needs no cluster change.
